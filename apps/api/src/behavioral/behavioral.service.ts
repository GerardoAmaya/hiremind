import { Inject, Injectable, Logger } from '@nestjs/common';
import { buildBehavioralInterviewerPrompt, RESUME_TRANSCRIPT_SEGMENTS } from '@hiremind/ai';
import {
  assertTransition,
  BEHAVIORAL_MAX_RECONNECTS,
  behavioralEvaluationSchema,
  DEFENSE_MAX_RECONNECTS,
  TECHNICAL_MAX_RECONNECTS,
  candidateProfileSchema,
  ROUND_CLOSING_END_REASONS,
  SIGNED_URL_TTL_SECONDS,
  effectiveTechnicalQuestionCount,
  speakerSchema,
  type ApiEnv,
  type BehavioralRoundDetail,
  type SignedUrl,
  type VoiceCompleteRequest,
  type VoiceRedeemResponse,
  type VoiceTicketResponse,
  DEMO_LIVE_ROUND_SECONDS,
  DEMO_LIVE_ROUNDS_PER_VISITOR,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import type { AuthContext } from '../auth/guards.js';
import { type CandidateClaims, hashToken } from '../auth/token.service.js';
import { loadInterviewForSession } from '../candidate-portal/candidate-portal.service.js';
import {
  ApiError,
  badRequest,
  conflict,
  demoFeatureDisabled,
  demoLiveRoundUsed,
  notFound,
  unauthorized,
} from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { DefenseEvalProcessor } from '../defense/defense-eval.processor.js';
import { DEFENSE_MAX_MS, DefenseService } from '../defense/defense.service.js';
import { StorageService } from '../storage/storage.service.js';
import { TechnicalEvalProcessor } from '../technical-interview/technical-eval.processor.js';
import {
  TECHNICAL_MAX_MS,
  TechnicalInterviewService,
} from '../technical-interview/technical-interview.service.js';
import { BehavioralEvalProcessor } from './behavioral-eval.processor.js';
import { BEHAVIORAL_MAX_MS, orgVoiceUsageMs, recordingKeyFor, roundUsage } from './round-state.js';
import { VoiceTicketService } from './voice-ticket.service.js';

export const voiceQuotaExceeded = () =>
  new ApiError(429, 'quota_exceeded', 'Daily voice minutes reached for this organization');
const invalidTicket = () => unauthorized('Invalid or expired ticket');

/** Datos de cierre de una sesión: los del gateway, o los del barrido (sin proveedor ni modelo). */
type SessionClose = Omit<VoiceCompleteRequest, 'provider' | 'model'> & {
  provider: string | null;
  model: string | null;
};

/** Ronda a evaluar tras cerrar una sesión (se encola después del commit). */
interface ClosedRound {
  type: 'BEHAVIORAL' | 'DEFENSE' | 'TECHNICAL';
  organizationId: string;
  roundId: string;
  generation: number;
}

/**
 * Ronda conductual por voz (F3): tickets del candidato, canje y cierre de sesiones desde el
 * gateway, y lectura para el reclutador. Toda consulta va con el contexto de empresa (RLS).
 */
/** F8: estado de la ronda en vivo si la empresa es demo (null = empresa normal). */
async function demoVoiceGate(tx: Tx, orgId: string): Promise<{ used: boolean } | null> {
  const org = await tx.organization.findUnique({
    where: { id: orgId },
    select: { isDemo: true, demoLiveRoundsUsed: true },
  });
  if (org?.isDemo !== true) return null;
  return { used: org.demoLiveRoundsUsed >= DEMO_LIVE_ROUNDS_PER_VISITOR };
}

/**
 * F8: reclama la única sesión de voz en vivo de una empresa demo (incremento condicional, atómico
 * ante dos canjes a la vez). Devuelve false si la empresa no es demo; si ya se usó, 409.
 */
async function claimDemoLiveRound(tx: Tx, orgId: string): Promise<boolean> {
  const gate = await demoVoiceGate(tx, orgId);
  if (gate === null) return false;
  const claimed = await tx.organization.updateMany({
    where: { id: orgId, isDemo: true, demoLiveRoundsUsed: { lt: DEMO_LIVE_ROUNDS_PER_VISITOR } },
    data: { demoLiveRoundsUsed: { increment: 1 } },
  });
  if (claimed.count !== 1) throw demoLiveRoundUsed();
  return true;
}

@Injectable()
export class BehavioralService {
  private readonly logger = new Logger('Behavioral');

  constructor(
    private readonly db: DbService,
    private readonly tickets: VoiceTicketService,
    private readonly storage: StorageService,
    private readonly evaluations: BehavioralEvalProcessor,
    private readonly defense: DefenseService,
    private readonly defenseEvaluations: DefenseEvalProcessor,
    private readonly technical: TechnicalInterviewService,
    private readonly technicalEvaluations: TechnicalEvalProcessor,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private get voiceQuotaMs(): number {
    return this.env.ORG_VOICE_MINUTES_PER_DAY * 60_000;
  }

  // ------------------------------------------------------------------------------------------
  // Candidato
  // ------------------------------------------------------------------------------------------

  /**
   * Ticket de voz: con la entrevista en CONSENTED (primera conexión) o en BEHAVIORAL con la ronda
   * en curso, reconexiones disponibles y tiempo restante. Crea la ronda (PENDING) si no existe.
   */
  async issueTicket(claims: CandidateClaims): Promise<VoiceTicketResponse> {
    const now = new Date();
    return this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw unauthorized('Invalid or expired session');
      const job = await tx.interview.findUniqueOrThrow({
        where: { id: interview.id },
        select: {
          job: {
            select: {
              language: true,
              behavioralPersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
        },
      });

      let round = await tx.round.findUnique({
        where: { interviewId_type: { interviewId: interview.id, type: 'BEHAVIORAL' } },
        select: { id: true, status: true, durationMs: true },
      });
      const usage = round === null ? null : await roundUsage(tx, round, now);
      if (interview.status === 'CONSENTED') {
        if (round !== null && round.status !== 'PENDING') throw roundNotAvailable();
      } else if (interview.status === 'BEHAVIORAL') {
        if (round?.status !== 'IN_PROGRESS' || usage === null) throw roundNotAvailable();
        if (usage.sessionsUsed - 1 >= BEHAVIORAL_MAX_RECONNECTS) {
          throw conflict('No reconnections left for this round');
        }
      } else {
        throw roundNotAvailable();
      }

      // F8: en una demo, una sola sesión en vivo y corta (sin reconexiones).
      const demo = await demoVoiceGate(tx, claims.orgId);
      if (demo !== null && (demo.used || interview.status !== 'CONSENTED')) {
        throw demoLiveRoundUsed();
      }
      const roundRemainingMs = Math.min(
        BEHAVIORAL_MAX_MS - (usage?.usedMs ?? 0),
        demo === null ? Number.POSITIVE_INFINITY : DEMO_LIVE_ROUND_SECONDS * 1000,
      );
      if (roundRemainingMs < 1000) throw conflict('No time left in this round');
      const quotaRemainingMs = this.voiceQuotaMs - (await orgVoiceUsageMs(tx, now));
      if (quotaRemainingMs < 1000) throw voiceQuotaExceeded();

      if (round === null) {
        // Dos pestañas a la vez: la única fila la garantiza el índice único (interviewId, type).
        await tx.round.createMany({
          data: [{ organizationId: claims.orgId, interviewId: interview.id, type: 'BEHAVIORAL' }],
          skipDuplicates: true,
        });
        round = await tx.round.findUniqueOrThrow({
          where: { interviewId_type: { interviewId: interview.id, type: 'BEHAVIORAL' } },
          select: { id: true, status: true, durationMs: true },
        });
      }

      // Un ticket nuevo invalida los que no se canjearon (solo uno en vuelo por ronda).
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
      const persona = job.job.behavioralPersona;
      return {
        ticket: issued.ticket,
        expiresAt: issued.expiresAt.toISOString(),
        language: job.job.language,
        persona: { name: persona.name, role: persona.role, avatarUrl: persona.avatarUrl },
        maxSeconds: Math.floor(Math.min(roundRemainingMs, quotaRemainingMs) / 1000),
        elapsedSeconds: Math.floor((usage?.usedMs ?? 0) / 1000),
      };
    });
  }

  // ------------------------------------------------------------------------------------------
  // Gateway (rutas internas firmadas)
  // ------------------------------------------------------------------------------------------

  /**
   * Canje del ticket (un solo uso): ISSUED -> ACTIVE de forma atómica, CONSENTED -> BEHAVIORAL,
   * ronda PENDING -> IN_PROGRESS, y devuelve el prompt del entrevistador ya armado.
   */
  async redeem(ticket: string): Promise<VoiceRedeemResponse> {
    const claims = await this.tickets.verify(ticket);
    if (claims === null) throw invalidTicket();
    const now = new Date();

    return this.db.asOrg(claims.organizationId, async (tx) => {
      // Un solo uso: solo el primer canje encuentra la fila en ISSUED con ese hash.
      const flipped = await tx.voiceSession.updateMany({
        where: { id: claims.voiceSessionId, ticketHash: hashToken(claims.jti), status: 'ISSUED' },
        data: { status: 'ACTIVE', redeemedAt: now },
      });
      if (flipped.count !== 1) throw invalidTicket();
      // F8: la única ronda en vivo de la demo se reclama aquí, de forma atómica (misma
      // transacción que el canje: si falla, el ticket tampoco queda canjeado).
      const demo = await claimDemoLiveRound(tx, claims.organizationId);

      const session = await tx.voiceSession.findUniqueOrThrow({
        where: { id: claims.voiceSessionId },
        select: {
          round: {
            select: { id: true, type: true, status: true, durationMs: true, interviewId: true },
          },
        },
      });
      const round = session.round;
      if (round.interviewId !== claims.interviewId) throw invalidTicket();
      // F6: la misma ruta de canje sirve a la defensa (la ronda dice de qué tipo es la sesión).
      if (round.type === 'DEFENSE') {
        // La demo solo tiene la ronda conductual en vivo.
        if (demo) throw demoFeatureDisabled();
        return this.defense.redeemInTx(
          tx,
          {
            organizationId: claims.organizationId,
            voiceSessionId: claims.voiceSessionId,
            interviewId: claims.interviewId,
          },
          round,
          now,
        );
      }
      // Modo TECHNICAL_INTERVIEW: la entrevista técnica por voz usa la misma ruta de canje.
      if (round.type === 'TECHNICAL') {
        if (demo) throw demoFeatureDisabled();
        return this.technical.redeemInTx(
          tx,
          {
            organizationId: claims.organizationId,
            voiceSessionId: claims.voiceSessionId,
            interviewId: claims.interviewId,
          },
          round,
          now,
        );
      }
      if (round.type !== 'BEHAVIORAL') throw invalidTicket();
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: round.interviewId },
        select: {
          status: true,
          organization: { select: { name: true } },
          candidate: { select: { name: true, profile: true, profileStatus: true } },
          job: {
            select: {
              title: true,
              level: true,
              stack: true,
              description: true,
              language: true,
              category: true,
              technicalQuestions: true,
              behavioralTechnicalQuestions: true,
              behavioralPersona: { select: { name: true, personality: true, voice: true } },
            },
          },
        },
      });

      // Cualquier fallo de aquí en adelante revierte también el canje (misma transacción).
      if (interview.status === 'CONSENTED') {
        assertTransition('CONSENTED', 'BEHAVIORAL');
        const moved = await tx.interview.updateMany({
          where: { id: round.interviewId, status: 'CONSENTED' },
          data: { status: 'BEHAVIORAL' },
        });
        if (moved.count !== 1) throw invalidTicket();
        await audit(tx, {
          organizationId: claims.organizationId,
          actorId: null,
          action: 'interview.behavioral_started',
          targetType: 'Interview',
          targetId: round.interviewId,
          before: { status: 'CONSENTED' },
          after: { status: 'BEHAVIORAL' },
        });
      } else if (interview.status !== 'BEHAVIORAL') {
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
      const roundRemainingMs = Math.min(
        BEHAVIORAL_MAX_MS - usage.usedMs,
        demo ? DEMO_LIVE_ROUND_SECONDS * 1000 : Number.POSITIVE_INFINITY,
      );
      if (roundRemainingMs < 1000) throw invalidTicket();
      const quotaRemainingMs = this.voiceQuotaMs - (await orgVoiceUsageMs(tx, now));
      if (quotaRemainingMs < 1000) throw voiceQuotaExceeded();
      const maxSeconds = Math.floor(Math.min(roundRemainingMs, quotaRemainingMs) / 1000);
      const resumed = usage.endedSessions > 0;

      // Desfase provisional; el definitivo se fija al cerrar (sesiones que terminan en desorden).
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
      const profile =
        interview.candidate.profileStatus === 'READY'
          ? candidateProfileSchema.safeParse(interview.candidate.profile)
          : null;
      const job = interview.job;
      const prompt = buildBehavioralInterviewerPrompt({
        language: job.language,
        persona: job.behavioralPersona,
        organizationName: interview.organization.name,
        job: {
          title: job.title,
          level: job.level,
          stack: job.stack,
          description: job.description,
          category: job.category,
          technicalQuestions: effectiveTechnicalQuestionCount(
            job.behavioralTechnicalQuestions,
            job.technicalQuestions,
          ),
          writtenQuestions: job.behavioralTechnicalQuestions,
        },
        candidate: {
          name: interview.candidate.name,
          profile: profile?.success === true ? profile.data : null,
        },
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
        after: { roundId: round.id, resumed, maxSeconds, promptRef: prompt.promptRef },
      });

      return {
        voiceSessionId: claims.voiceSessionId,
        organizationId: claims.organizationId,
        interviewId: round.interviewId,
        roundId: round.id,
        language: job.language,
        systemPrompt: prompt.systemPrompt,
        promptRef: prompt.promptRef,
        voiceName: job.behavioralPersona.voice,
        maxSeconds,
        recordingKey: recordingKeyFor({
          organizationId: claims.organizationId,
          interviewId: round.interviewId,
          roundId: round.id,
          voiceSessionId: claims.voiceSessionId,
        }),
        resumed,
        // F8: el gateway corta la sesión de la demo a estos segundos pase lo que pase.
        ...(demo ? { demo: { maxSeconds } } : {}),
      };
    });
  }

  /**
   * Cierre de una sesión (idempotente). Guarda la transcripción con tiempos relativos a la ronda,
   * la grabación (solo con la llave esperada), las métricas, y cierra la ronda si corresponde.
   */
  async complete(voiceSessionId: string, input: VoiceCompleteRequest): Promise<void> {
    const organizationId = await this.db.authFlow(async (tx, ctx) => {
      // RLS: sin empresa en contexto, solo la fila con ese id exacto.
      await ctx.set({ lookupId: voiceSessionId });
      const row = await tx.voiceSession.findUnique({
        where: { id: voiceSessionId },
        select: { organizationId: true },
      });
      return row?.organizationId ?? null;
    });
    if (organizationId === null) throw notFound('Voice session not found');
    const now = new Date();
    const result = await this.db.asOrg(organizationId, (tx) =>
      this.closeSession(tx, organizationId, voiceSessionId, input, now, 'voice_session.completed'),
    );
    await this.enqueueEvaluation(result.closedRound);
  }

  /**
   * Barrido (F3): cierra como `disconnected` una sesión ACTIVE que el gateway nunca reportó. Sin
   * transcripción ni grabación, y con duración 0: pasado el tope, una sesión colgada ya no suma
   * tiempo (ver ACTIVE_SESSION_STALE_MS), así que el candidato no pierde minutos por la caída. La
   * ronda se recalcula igual que en `complete` (se cierra si ya no quedan reconexiones).
   * Devuelve true si esta llamada cerró la sesión (false si ya estaba cerrada).
   */
  async expireStaleSession(organizationId: string, voiceSessionId: string): Promise<boolean> {
    const now = new Date();
    const result = await this.db.asOrg(organizationId, (tx) =>
      this.closeSession(
        tx,
        organizationId,
        voiceSessionId,
        {
          endReason: 'disconnected',
          durationMs: 0,
          provider: null,
          model: null,
          latency: { p50Ms: null, p95Ms: null, samples: 0 },
          segments: [],
          recording: null,
        },
        now,
        'voice_session.expired',
      ),
    );
    await this.enqueueEvaluation(result.closedRound);
    return result.ended;
  }

  /** Encola la evaluación de una ronda recién cerrada (después del commit). */
  private async enqueueEvaluation(closed: ClosedRound | null): Promise<void> {
    if (closed === null) return;
    try {
      if (closed.type === 'DEFENSE') {
        await this.defenseEvaluations.enqueue(
          closed.organizationId,
          closed.roundId,
          closed.generation,
        );
      } else if (closed.type === 'TECHNICAL') {
        await this.technicalEvaluations.enqueue(
          closed.organizationId,
          closed.roundId,
          closed.generation,
        );
      } else {
        await this.evaluations.enqueue(closed.organizationId, closed.roundId, closed.generation);
      }
    } catch (error) {
      // La ronda queda COMPLETED: el reclutador puede reencolar la evaluación.
      this.logger.error(
        `Could not enqueue the ${closed.type.toLowerCase()} evaluation (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }
  }

  /**
   * Núcleo del cierre de una sesión, compartido por `complete` (gateway) y el barrido. Bloquea la
   * ronda, pasa la sesión de ACTIVE a ENDED (una sola vez), guarda transcripción y grabación, y
   * cierra la ronda si corresponde. Corre dentro de la transacción de la empresa (RLS).
   */
  private async closeSession(
    tx: Tx,
    organizationId: string,
    voiceSessionId: string,
    input: SessionClose,
    now: Date,
    auditAction: 'voice_session.completed' | 'voice_session.expired',
  ): Promise<{ ended: boolean; closedRound: ClosedRound | null }> {
    const session = await tx.voiceSession.findUniqueOrThrow({
      where: { id: voiceSessionId },
      select: {
        status: true,
        roundId: true,
        round: {
          select: {
            type: true,
            interviewId: true,
            interview: { select: { job: { select: { language: true } } } },
          },
        },
      },
    });
    if (session.status === 'ENDED') return { ended: false, closedRound: null };
    const roundType = session.round.type;
    if (roundType !== 'BEHAVIORAL' && roundType !== 'DEFENSE' && roundType !== 'TECHNICAL') {
      throw conflict('Not a voice round');
    }
    // Topes por tipo de ronda (F3 conductual, F6 defensa, entrevista técnica).
    const maxMs =
      roundType === 'DEFENSE'
        ? DEFENSE_MAX_MS
        : roundType === 'TECHNICAL'
          ? TECHNICAL_MAX_MS
          : BEHAVIORAL_MAX_MS;
    const maxReconnects =
      roundType === 'DEFENSE'
        ? DEFENSE_MAX_RECONNECTS
        : roundType === 'TECHNICAL'
          ? TECHNICAL_MAX_RECONNECTS
          : BEHAVIORAL_MAX_RECONNECTS;
    if (session.status !== 'ACTIVE') throw conflict('Voice session was never started');

    // Nunca se confía en otra llave: el gateway solo puede reportar la de esta sesión.
    const expectedKey = recordingKeyFor({
      organizationId,
      interviewId: session.round.interviewId,
      roundId: session.roundId,
      voiceSessionId,
    });
    if (input.recording !== null && input.recording.key !== expectedKey) {
      throw badRequest('Unexpected recording key');
    }

    // Bloquea la ronda: los cierres concurrentes de la misma ronda se serializan aquí.
    const locked = await tx.$queryRaw<
      { durationMs: number; status: string; evalGeneration: number }[]
    >`
        SELECT "durationMs", "status"::text AS "status", "evalGeneration"
        FROM "Round" WHERE "id" = ${session.roundId}::uuid FOR UPDATE`;
    const round = locked[0];
    if (round === undefined) throw notFound('Round not found');
    const offset = round.durationMs;

    const flipped = await tx.voiceSession.updateMany({
      where: { id: voiceSessionId, status: 'ACTIVE' },
      data: {
        status: 'ENDED',
        endedAt: now,
        endReason: input.endReason,
        durationMs: input.durationMs,
        provider: input.provider,
        model: input.model,
        latencyP50Ms: input.latency.p50Ms,
        latencyP95Ms: input.latency.p95Ms,
        latencySamples: input.latency.samples,
        timelineOffsetMs: offset,
      },
    });
    // Otro cierre de la misma sesión ganó la carrera: no-op.
    if (flipped.count !== 1) return { ended: false, closedRound: null };

    const last = await tx.transcriptSegment.aggregate({
      _max: { seq: true },
      where: { roundId: session.roundId },
    });
    const firstSeq = (last._max.seq ?? -1) + 1;
    const language = session.round.interview.job.language;
    // Orden estable por inicio: seq queda cronológico aunque el gateway mande en desorden.
    const segments = input.segments
      .map((segment, index) => ({ segment, index }))
      .sort((a, b) => a.segment.startMs - b.segment.startMs || a.index - b.index);
    if (segments.length > 0) {
      await tx.transcriptSegment.createMany({
        data: segments.map(({ segment }, i) => ({
          organizationId,
          roundId: session.roundId,
          voiceSessionId,
          seq: firstSeq + i,
          speaker: segment.speaker,
          text: segment.text,
          startMs: offset + segment.startMs,
          endMs: offset + segment.endMs,
          language,
        })),
      });
    }
    if (input.recording !== null) {
      await tx.recording.create({
        data: {
          organizationId,
          roundId: session.roundId,
          voiceSessionId,
          key: expectedKey,
          mimeType: input.recording.mimeType,
          durationMs: input.recording.durationMs,
          bytes: input.recording.bytes,
        },
      });
    }

    // F6: línea de tiempo de resaltados, revalidada contra el banco (solo en la defensa).
    const highlights =
      roundType === 'DEFENSE'
        ? await this.defense.storeHighlights(tx, {
            organizationId,
            interviewId: session.round.interviewId,
            roundId: session.roundId,
            voiceSessionId,
            offsetMs: offset,
            durationMs: input.durationMs,
            highlights: input.highlights ?? [],
          })
        : 0;

    const totalMs = offset + input.durationMs;
    const usage = await roundUsage(
      tx,
      { id: session.roundId, durationMs: totalMs },
      now,
      voiceSessionId,
    );
    // Se cierra por motivo explícito, o porque ya no queda tiempo ni reconexiones posibles.
    const exhausted =
      usage.otherActive === 0 && (totalMs >= maxMs || usage.sessionsUsed - 1 >= maxReconnects);
    const closing = ROUND_CLOSING_END_REASONS.includes(input.endReason) || exhausted;
    const closesNow = closing && round.status === 'IN_PROGRESS';
    await tx.round.update({
      where: { id: session.roundId },
      data: {
        durationMs: { increment: input.durationMs },
        ...(closesNow ? { status: 'COMPLETED', endedAt: now } : {}),
      },
    });
    if (closesNow && roundType === 'DEFENSE') {
      // F6: al cerrarse la defensa la entrevista pasa DEFENSE -> EVALUATING (el informe es F7).
      assertTransition('DEFENSE', 'EVALUATING');
      const moved = await tx.interview.updateMany({
        where: { id: session.round.interviewId, status: 'DEFENSE' },
        data: { status: 'EVALUATING' },
      });
      if (moved.count === 1) {
        await audit(tx, {
          organizationId,
          actorId: null,
          action: 'interview.defense_completed',
          targetType: 'Interview',
          targetId: session.round.interviewId,
          before: { status: 'DEFENSE' },
          after: { status: 'EVALUATING' },
        });
      }
    }
    if (closesNow && roundType === 'TECHNICAL') {
      // Modo TECHNICAL_INTERVIEW: al cerrarse la entrevista técnica, TECHNICAL -> EVALUATING.
      assertTransition('TECHNICAL', 'EVALUATING');
      const moved = await tx.interview.updateMany({
        where: { id: session.round.interviewId, status: 'TECHNICAL' },
        data: { status: 'EVALUATING' },
      });
      if (moved.count === 1) {
        await audit(tx, {
          organizationId,
          actorId: null,
          action: 'interview.technical_completed',
          targetType: 'Interview',
          targetId: session.round.interviewId,
          before: { status: 'TECHNICAL' },
          after: { status: 'EVALUATING' },
        });
      }
    }
    if (closesNow && roundType === 'BEHAVIORAL') {
      await notifyInterview(tx, {
        organizationId,
        interviewId: session.round.interviewId,
        type: 'BEHAVIORAL_COMPLETED',
      });
    }
    if (closesNow && roundType === 'TECHNICAL') {
      await notifyInterview(tx, {
        organizationId,
        interviewId: session.round.interviewId,
        type: 'TECHNICAL_COMPLETED',
      });
    }

    await audit(tx, {
      organizationId,
      actorId: null,
      action: auditAction,
      targetType: 'VoiceSession',
      targetId: voiceSessionId,
      after: {
        endReason: input.endReason,
        durationMs: input.durationMs,
        segments: segments.length,
        hasRecording: input.recording !== null,
        roundCompleted: closesNow,
        ...(roundType === 'DEFENSE' ? { highlights } : {}),
      },
    });
    return {
      ended: true,
      closedRound: closesNow
        ? {
            type: roundType,
            organizationId,
            roundId: session.roundId,
            generation: round.evalGeneration,
          }
        : null,
    };
  }

  // ------------------------------------------------------------------------------------------
  // Reclutador (contexto autenticado; la ronda se busca siempre dentro de la empresa)
  // ------------------------------------------------------------------------------------------

  async detail(interviewId: string): Promise<BehavioralRoundDetail> {
    return this.db.tenant(async (tx) => {
      const round = await findBehavioralRound(tx, interviewId);
      if (round === null) throw notFound('Behavioral round not found');
      // En serie: una transacción es una sola conexión (sin consultas concurrentes).
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: interviewId },
        select: {
          job: {
            select: {
              language: true,
              behavioralPersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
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
          model: true,
          promptRef: true,
          discardedEvidence: true,
          createdAt: true,
        },
      });
      const result =
        evaluation === null ? null : behavioralEvaluationSchema.safeParse(evaluation.result);
      const persona = interview.job.behavioralPersona;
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
        // El índice es la posición en la transcripción: el mismo que ve el evaluador.
        transcript: segments.flatMap((s, index) => {
          const speaker = speakerSchema.safeParse(s.speaker);
          return speaker.success
            ? [{ index, speaker: speaker.data, text: s.text, startMs: s.startMs, endMs: s.endMs }]
            : [];
        }),
        score: round.score,
        evaluation:
          evaluation === null || result?.success !== true
            ? null
            : {
                result: result.data,
                model: evaluation.model,
                promptRef: evaluation.promptRef,
                discardedEvidence: evaluation.discardedEvidence,
                createdAt: evaluation.createdAt.toISOString(),
              },
      };
    });
  }

  /**
   * URL firmada (5 min) de la grabación. Si la ronda tuvo varias sesiones (reconexiones), cada una
   * tiene su archivo y se devuelve la MÁS RECIENTE; las anteriores quedan guardadas.
   */
  async recordingUrl(auth: AuthContext, interviewId: string): Promise<SignedUrl> {
    const key = await this.db.tenant(async (tx) => {
      const round = await findBehavioralRound(tx, interviewId);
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

  /** Reencola la evaluación (solo OWNER): si falló o nunca llegó a correr. */
  async reevaluate(auth: AuthContext, interviewId: string): Promise<void> {
    const job = await this.db.tenant(async (tx) => {
      const round = await findBehavioralRound(tx, interviewId);
      if (round === null) throw notFound('Behavioral round not found');
      const existing = await tx.evaluation.findUnique({
        where: { roundId: round.id },
        select: { id: true },
      });
      if (existing !== null || round.status === 'EVALUATED') {
        throw conflict('The round already has an evaluation');
      }
      if (round.status !== 'COMPLETED' && round.status !== 'FAILED') {
        throw conflict('The round is not ready to be evaluated');
      }
      const updated = await tx.round.update({
        where: { id: round.id },
        data: { status: 'COMPLETED', evalGeneration: { increment: 1 } },
        select: { evalGeneration: true },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'round.evaluation_requested',
        targetType: 'Round',
        targetId: round.id,
        before: { status: round.status },
        after: { status: 'COMPLETED', generation: updated.evalGeneration },
      });
      return { roundId: round.id, generation: updated.evalGeneration };
    });
    try {
      await this.evaluations.enqueue(auth.orgId, job.roundId, job.generation);
    } catch {
      throw new ApiError(503, 'internal', 'Could not enqueue the evaluation, try again later');
    }
  }
}

function roundNotAvailable(): ApiError {
  return conflict('The behavioral round is not available');
}

function findBehavioralRound(tx: Tx, interviewId: string) {
  return tx.round.findUnique({
    where: { interviewId_type: { interviewId, type: 'BEHAVIORAL' } },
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
