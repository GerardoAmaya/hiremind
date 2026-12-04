import { Inject, Injectable } from '@nestjs/common';
import { buildTechnicalInterviewerPrompt, RESUME_TRANSCRIPT_SEGMENTS } from '@hiremind/ai';
import {
  assertTransition,
  frozenTechnicalQuestionListSchema,
  SIGNED_URL_TTL_SECONDS,
  speakerSchema,
  TECHNICAL_MAX_RECONNECTS,
  TECHNICAL_MAX_SECONDS,
  TECHNICAL_TARGET_MINUTES,
  technicalInterviewEvaluationResultSchema,
  technicalQuestionId,
  type ApiEnv,
  type FrozenTechnicalQuestion,
  type RoundStatus,
  type SignedUrl,
  type TechnicalInterviewCandidateState,
  type TechnicalInterviewCandidateStatus,
  type TechnicalRoundDetail,
  type VoiceRedeemResponse,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import type { CandidateClaims } from '../auth/token.service.js';
import { orgVoiceUsageMs, recordingKeyFor, roundUsage } from '../behavioral/round-state.js';
import { VoiceTicketService } from '../behavioral/voice-ticket.service.js';
import { loadInterviewForSession } from '../candidate-portal/candidate-portal.service.js';
import { ApiError, conflict, notFound, unauthorized } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { storedTechnicalQuestions } from '../jobs/jobs.service.js';
import { StorageService } from '../storage/storage.service.js';

export const TECHNICAL_MAX_MS = TECHNICAL_MAX_SECONDS * 1000;

const invalidTicket = () => unauthorized('Invalid or expired ticket');
const voiceQuotaExceeded = () =>
  new ApiError(429, 'quota_exceeded', 'Daily voice minutes reached for this organization');
const technicalNotAvailable = () => conflict('The technical interview is not available');

/** Reconexiones que le quedan a la ronda técnica. */
function reconnectsLeft(status: RoundStatus | null, sessionsUsed: number): number {
  if (status === null) return TECHNICAL_MAX_RECONNECTS;
  if (status !== 'PENDING' && status !== 'IN_PROGRESS') return 0;
  return Math.max(0, TECHNICAL_MAX_RECONNECTS - Math.max(0, sessionsUsed - 1));
}

/** La ronda conductual terminó (con o sin evaluación): ya se puede pasar a la técnica. */
function behavioralClosed(status: RoundStatus | undefined): boolean {
  return status !== undefined && status !== 'PENDING' && status !== 'IN_PROGRESS';
}

/** Preguntas congeladas de una entrevista (vacío si no hay o el JSON no cuadra). */
export function frozenQuestions(value: unknown): FrozenTechnicalQuestion[] {
  const parsed = frozenTechnicalQuestionListSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/**
 * Modo TECHNICAL_INTERVIEW · Entrevista técnica por voz: estado y ticket del candidato, canje (lo
 * llama BehavioralService cuando la sesión es de la ronda TECHNICAL) y vistas del reclutador.
 * Reusa la infraestructura de voz de F3 (tickets, gateway, transcripción, grabación, barrido).
 * Toda consulta va con el contexto de empresa (RLS).
 */
@Injectable()
export class TechnicalInterviewService {
  constructor(
    private readonly db: DbService,
    private readonly tickets: VoiceTicketService,
    private readonly storage: StorageService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private get voiceQuotaMs(): number {
    return this.env.ORG_VOICE_MINUTES_PER_DAY * 60_000;
  }

  // ------------------------------------------------------------------------------------------
  // Candidato
  // ------------------------------------------------------------------------------------------

  async candidateStatus(claims: CandidateClaims): Promise<TechnicalInterviewCandidateStatus> {
    return this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw unauthorized('Invalid or expired session');
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interview.id },
        select: {
          job: {
            select: {
              evaluationMode: true,
              technicalInterviewQuestions: true,
              defensePersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
          technicalQuestionSet: { select: { questions: true } },
          rounds: { select: { id: true, type: true, status: true } },
        },
      });
      const behavioral = row.rounds.find((r) => r.type === 'BEHAVIORAL');
      const round = row.rounds.find((r) => r.type === 'TECHNICAL') ?? null;
      const sessionsUsed =
        round === null
          ? 0
          : await tx.voiceSession.count({
              where: { roundId: round.id, status: { in: ['ACTIVE', 'ENDED'] } },
            });
      let state: TechnicalInterviewCandidateState;
      if (row.job.evaluationMode !== 'TECHNICAL_INTERVIEW') state = 'NOT_READY';
      else if (interview.status === 'EVALUATING' || interview.status === 'COMPLETED')
        state = 'COMPLETED';
      else if (round?.status === 'IN_PROGRESS') state = 'IN_PROGRESS';
      else if (round !== null && round.status !== 'PENDING') state = 'COMPLETED';
      else if (
        interview.status === 'TECHNICAL' ||
        (interview.status === 'BEHAVIORAL' && behavioralClosed(behavioral?.status))
      )
        state = 'READY';
      else state = 'NOT_READY';
      const frozen = frozenQuestions(row.technicalQuestionSet?.questions);
      const persona = row.job.defensePersona;
      return {
        state,
        persona: { name: persona.name, role: persona.role, avatarUrl: persona.avatarUrl },
        questionCount:
          frozen.length > 0
            ? frozen.length
            : storedTechnicalQuestions(row.job.technicalInterviewQuestions).length,
        targetMinutes: TECHNICAL_TARGET_MINUTES,
        maxSeconds: TECHNICAL_MAX_SECONDS,
        roundStatus: round?.status ?? null,
        reconnectsLeft: reconnectsLeft(round?.status ?? null, sessionsUsed),
      };
    });
  }

  /**
   * Ticket de voz de la entrevista técnica: vacante en modo TECHNICAL_INTERVIEW y, o bien la
   * entrevista en BEHAVIORAL con la ronda conductual cerrada (primera conexión), o bien en
   * TECHNICAL con la ronda en curso, reconexiones y tiempo. Al crear la ronda congela las
   * preguntas de la vacante para esta entrevista (lo que se pregunta y se califica).
   */
  async issueTicket(claims: CandidateClaims): Promise<VoiceTicketResponse> {
    const now = new Date();
    return this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw unauthorized('Invalid or expired session');
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interview.id },
        select: {
          job: {
            select: {
              language: true,
              evaluationMode: true,
              technicalInterviewQuestions: true,
              defensePersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
          technicalQuestionSet: { select: { id: true } },
          rounds: { select: { type: true, status: true } },
        },
      });
      if (row.job.evaluationMode !== 'TECHNICAL_INTERVIEW') throw technicalNotAvailable();
      const behavioral = row.rounds.find((r) => r.type === 'BEHAVIORAL');

      let round = await tx.round.findUnique({
        where: { interviewId_type: { interviewId: interview.id, type: 'TECHNICAL' } },
        select: { id: true, status: true, durationMs: true },
      });
      const usage = round === null ? null : await roundUsage(tx, round, now);
      if (interview.status === 'BEHAVIORAL') {
        if (!behavioralClosed(behavioral?.status)) throw technicalNotAvailable();
        if (round !== null && round.status !== 'PENDING') throw technicalNotAvailable();
      } else if (interview.status === 'TECHNICAL') {
        if (round?.status !== 'IN_PROGRESS' || usage === null) throw technicalNotAvailable();
        if (usage.sessionsUsed - 1 >= TECHNICAL_MAX_RECONNECTS) {
          throw conflict('No reconnections left for this round');
        }
      } else {
        throw technicalNotAvailable();
      }
      const roundRemainingMs = TECHNICAL_MAX_MS - (usage?.usedMs ?? 0);
      if (roundRemainingMs < 1000) throw conflict('No time left in this round');
      const quotaRemainingMs = this.voiceQuotaMs - (await orgVoiceUsageMs(tx, now));
      if (quotaRemainingMs < 1000) throw voiceQuotaExceeded();

      if (row.technicalQuestionSet === null) {
        const questions = storedTechnicalQuestions(row.job.technicalInterviewQuestions);
        // La vacante siempre trae 5 a 8 (CHECK en la base); si no, no hay entrevista posible.
        if (questions.length === 0) throw technicalNotAvailable();
        const frozen: FrozenTechnicalQuestion[] = questions.map((q, i) => ({
          id: technicalQuestionId(i),
          order: i + 1,
          text: q.text,
          expectedPoints: q.expectedPoints,
        }));
        await tx.technicalQuestionSet.createMany({
          data: [{ organizationId: claims.orgId, interviewId: interview.id, questions: frozen }],
          skipDuplicates: true,
        });
      }
      if (round === null) {
        await tx.round.createMany({
          data: [{ organizationId: claims.orgId, interviewId: interview.id, type: 'TECHNICAL' }],
          skipDuplicates: true,
        });
        round = await tx.round.findUniqueOrThrow({
          where: { interviewId_type: { interviewId: interview.id, type: 'TECHNICAL' } },
          select: { id: true, status: true, durationMs: true },
        });
      }
      await tx.voiceSession.deleteMany({ where: { roundId: round.id, status: 'ISSUED' } });
      const { jti, ticketHash } = this.tickets.newJti();
      const session = await tx.voiceSession.create({
        data: { organizationId: claims.orgId, roundId: round.id, ticketHash },
        select: { id: true },
      });
      const issued = await this.tickets.sign(
        {
          jti,
          voiceSessionId: session.id,
          organizationId: claims.orgId,
          interviewId: interview.id,
        },
        now,
      );
      const persona = row.job.defensePersona;
      return {
        ticket: issued.ticket,
        expiresAt: issued.expiresAt.toISOString(),
        language: row.job.language,
        persona: { name: persona.name, role: persona.role, avatarUrl: persona.avatarUrl },
        maxSeconds: Math.floor(Math.min(roundRemainingMs, quotaRemainingMs) / 1000),
        elapsedSeconds: Math.floor((usage?.usedMs ?? 0) / 1000),
      };
    });
  }

  // ------------------------------------------------------------------------------------------
  // Gateway (lo llama BehavioralService dentro de la transacción del canje)
  // ------------------------------------------------------------------------------------------

  /**
   * Canje de una sesión de la ronda TECHNICAL: la sesión ya pasó de ISSUED a ACTIVE en esta misma
   * transacción. BEHAVIORAL -> TECHNICAL en la primera conexión, arranca la ronda y arma
   * `technical-interviewer@1` con las preguntas congeladas (sin la nota de lo esperado).
   * Cualquier error revierte también el canje.
   */
  async redeemInTx(
    tx: Tx,
    claims: { organizationId: string; voiceSessionId: string; interviewId: string },
    round: { id: string; status: RoundStatus; durationMs: number },
    now: Date,
  ): Promise<VoiceRedeemResponse> {
    const interview = await tx.interview.findUniqueOrThrow({
      where: { id: claims.interviewId },
      select: {
        status: true,
        organization: { select: { name: true } },
        candidate: { select: { name: true } },
        job: {
          select: {
            title: true,
            level: true,
            language: true,
            category: true,
            evaluationMode: true,
            defensePersona: { select: { name: true, personality: true, voice: true } },
          },
        },
        technicalQuestionSet: { select: { questions: true } },
      },
    });
    if (interview.job.evaluationMode !== 'TECHNICAL_INTERVIEW') throw invalidTicket();
    const questions = frozenQuestions(interview.technicalQuestionSet?.questions);
    if (questions.length === 0) throw invalidTicket();

    if (interview.status === 'BEHAVIORAL') {
      assertTransition('BEHAVIORAL', 'TECHNICAL');
      const moved = await tx.interview.updateMany({
        where: { id: claims.interviewId, status: 'BEHAVIORAL' },
        data: { status: 'TECHNICAL' },
      });
      if (moved.count !== 1) throw invalidTicket();
      await audit(tx, {
        organizationId: claims.organizationId,
        actorId: null,
        action: 'interview.technical_started',
        targetType: 'Interview',
        targetId: claims.interviewId,
        before: { status: 'BEHAVIORAL' },
        after: { status: 'TECHNICAL' },
      });
    } else if (interview.status !== 'TECHNICAL') {
      throw invalidTicket();
    }
    if (round.status === 'PENDING') {
      await tx.round.updateMany({
        where: { id: round.id, status: 'PENDING' },
        data: { status: 'IN_PROGRESS', startedAt: now },
      });
    } else if (round.status !== 'IN_PROGRESS') {
      throw invalidTicket();
    }
    const usage = await roundUsage(tx, round, now, claims.voiceSessionId);
    const roundRemainingMs = TECHNICAL_MAX_MS - usage.usedMs;
    if (roundRemainingMs < 1000) throw invalidTicket();
    const quotaRemainingMs = this.voiceQuotaMs - (await orgVoiceUsageMs(tx, now));
    if (quotaRemainingMs < 1000) throw voiceQuotaExceeded();
    const maxSeconds = Math.floor(Math.min(roundRemainingMs, quotaRemainingMs) / 1000);
    const resumed = usage.endedSessions > 0;
    await tx.voiceSession.update({
      where: { id: claims.voiceSessionId },
      data: { timelineOffsetMs: round.durationMs },
    });
    const recent = resumed
      ? await tx.transcriptSegment.findMany({
          where: { roundId: round.id },
          orderBy: { seq: 'desc' },
          take: RESUME_TRANSCRIPT_SEGMENTS,
          select: { speaker: true, text: true },
        })
      : [];
    const job = interview.job;
    const prompt = buildTechnicalInterviewerPrompt({
      language: job.language,
      persona: { name: job.defensePersona.name, personality: job.defensePersona.personality },
      category: job.category,
      organizationName: interview.organization.name,
      job: { title: job.title, level: job.level },
      candidateName: interview.candidate.name,
      // Nunca la nota de lo esperado: el entrevistador no la puede insinuar.
      questions: questions.map((q) => ({ id: q.id, order: q.order, text: q.text })),
      remainingSeconds: maxSeconds,
      resume: resumed
        ? {
            recentTranscript: recent.reverse().flatMap((s) => {
              const speaker = speakerSchema.safeParse(s.speaker);
              return speaker.success ? [{ speaker: speaker.data, text: s.text }] : [];
            }),
          }
        : null,
    });
    await audit(tx, {
      organizationId: claims.organizationId,
      actorId: null,
      action: 'voice_session.redeemed',
      targetType: 'VoiceSession',
      targetId: claims.voiceSessionId,
      after: {
        roundId: round.id,
        roundType: 'TECHNICAL',
        resumed,
        maxSeconds,
        promptRef: prompt.promptRef,
        questions: questions.length,
      },
    });
    return {
      voiceSessionId: claims.voiceSessionId,
      organizationId: claims.organizationId,
      interviewId: claims.interviewId,
      roundId: round.id,
      language: job.language,
      systemPrompt: prompt.systemPrompt,
      promptRef: prompt.promptRef,
      voiceName: job.defensePersona.voice,
      maxSeconds,
      recordingKey: recordingKeyFor({
        organizationId: claims.organizationId,
        interviewId: claims.interviewId,
        roundId: round.id,
        voiceSessionId: claims.voiceSessionId,
      }),
      resumed,
      roundType: 'TECHNICAL',
    };
  }

  // ------------------------------------------------------------------------------------------
  // Reclutador (contexto autenticado; todo se busca dentro de la empresa)
  // ------------------------------------------------------------------------------------------

  async detail(interviewId: string): Promise<TechnicalRoundDetail> {
    return this.db.tenant(async (tx) => {
      const round = await findTechnicalRound(tx, interviewId);
      if (round === null) throw notFound('Technical round not found');
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: interviewId },
        select: {
          job: {
            select: {
              language: true,
              defensePersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
          technicalQuestionSet: { select: { questions: true } },
        },
      });
      const sessions = await tx.voiceSession.findMany({
        where: { roundId: round.id, status: { in: ['ACTIVE', 'ENDED'] } },
        orderBy: { issuedAt: 'asc' },
        select: {
          id: true,
          endReason: true,
          durationMs: true,
          latencyP50Ms: true,
          latencyP95Ms: true,
        },
      });
      const segments = await tx.transcriptSegment.findMany({
        where: { roundId: round.id },
        orderBy: { seq: 'asc' },
        select: { speaker: true, text: true, startMs: true, endMs: true },
      });
      const recordings = await tx.recording.count({ where: { roundId: round.id } });
      const evaluation = await tx.evaluation.findUnique({
        where: { roundId: round.id },
        select: {
          result: true,
          provider: true,
          model: true,
          promptRef: true,
          discardedEvidence: true,
          createdAt: true,
        },
      });
      const result =
        evaluation === null
          ? null
          : technicalInterviewEvaluationResultSchema.safeParse(evaluation.result);
      const persona = interview.job.defensePersona;
      return {
        roundId: round.id,
        status: round.status,
        startedAt: round.startedAt?.toISOString() ?? null,
        endedAt: round.endedAt?.toISOString() ?? null,
        durationMs: round.durationMs,
        persona: { name: persona.name, role: persona.role, avatarUrl: persona.avatarUrl },
        language: interview.job.language,
        sessions,
        hasRecording: recordings > 0,
        transcript: segments.flatMap((s, index) => {
          const speaker = speakerSchema.safeParse(s.speaker);
          return speaker.success
            ? [{ index, speaker: speaker.data, text: s.text, startMs: s.startMs, endMs: s.endMs }]
            : [];
        }),
        questions: frozenQuestions(interview.technicalQuestionSet?.questions),
        score: round.score,
        evaluation:
          evaluation === null || result?.success !== true
            ? null
            : {
                result: result.data,
                provider: evaluation.provider,
                model: evaluation.model,
                promptRef: evaluation.promptRef,
                discardedEvidence: evaluation.discardedEvidence,
                createdAt: evaluation.createdAt.toISOString(),
              },
      };
    });
  }

  /** URL firmada (5 min) de la grabación más reciente de la entrevista técnica. */
  async recordingUrl(auth: AuthContext, interviewId: string): Promise<SignedUrl> {
    const key = await this.db.tenant(async (tx) => {
      const round = await findTechnicalRound(tx, interviewId);
      if (round === null) throw notFound('Recording not found');
      const recording = await tx.recording.findFirst({
        where: { roundId: round.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, key: true },
      });
      if (recording === null) throw notFound('Recording not found');
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'recording.viewed',
        targetType: 'Recording',
        targetId: recording.id,
      });
      return recording.key;
    });
    const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000);
    const url = await this.storage.signedGetUrl(key, SIGNED_URL_TTL_SECONDS);
    return { url, expiresAt: expiresAt.toISOString() };
  }
}

function findTechnicalRound(tx: Tx, interviewId: string) {
  return tx.round.findUnique({
    where: { interviewId_type: { interviewId, type: 'TECHNICAL' } },
    select: {
      id: true,
      status: true,
      startedAt: true,
      endedAt: true,
      durationMs: true,
      score: true,
    },
  });
}
