import { Inject, Injectable } from '@nestjs/common';
import {
  buildDefenseInterviewerPrompt,
  RESUME_TRANSCRIPT_SEGMENTS,
  type DefenseBankSection,
} from '@hiremind/ai';
import {
  DEFENSE_BANK_MAX_ATTEMPTS,
  DEFENSE_MAX_RECONNECTS,
  DEFENSE_MAX_SECONDS,
  DEFENSE_TARGET_MINUTES,
  defenseEvaluationResultSchema,
  defenseHighlightInputSchema,
  defenseModeForTemplate,
  defenseModeSchema,
  defensePersonaKindFor,
  defensePersonaKindSchema,
  defenseSnapshotFileMetaSchema,
  defenseSnapshotSchema,
  SIGNED_URL_TTL_SECONDS,
  speakerSchema,
  type ApiEnv,
  type ChallengeTemplateKey,
  type DefenseBankView,
  type DefenseCandidateState,
  type DefenseCandidateStatus,
  type DefenseHighlight,
  type DefenseHighlightInput,
  type DefenseMode,
  type DefenseQuestion,
  type DefenseRoundDetail,
  type DefenseSnapshot,
  type RoundStatus,
  type SignedUrl,
  type VoiceRedeemDefense,
  type VoiceRedeemResponse,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import type { CandidateClaims } from '../auth/token.service.js';
import { orgVoiceUsageMs, recordingKeyFor, roundUsage } from '../behavioral/round-state.js';
import { VoiceTicketService } from '../behavioral/voice-ticket.service.js';
import { loadInterviewForSession } from '../candidate-portal/candidate-portal.service.js';
import { ApiError, conflict, notFound, unauthorized } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { StorageService } from '../storage/storage.service.js';
import { selectedQuestions } from './anchors.js';
import { DefenseBankProcessor } from './defense-bank.processor.js';
import { bankQuestionsSchema } from './defense-eval.processor.js';
import { submissionSections } from './defense-sections.js';

export const DEFENSE_MAX_MS = DEFENSE_MAX_SECONDS * 1000;

const invalidTicket = () => unauthorized('Invalid or expired ticket');
const voiceQuotaExceeded = () =>
  new ApiError(429, 'quota_exceeded', 'Daily voice minutes reached for this organization');
const defenseNotAvailable = () => conflict('The defense is not available');
const snapshotFilesSchema = z.array(defenseSnapshotFileMetaSchema);

/** Reconexiones que le quedan a la ronda de defensa. */
function reconnectsLeft(status: RoundStatus | null, sessionsUsed: number): number {
  if (status === null) return DEFENSE_MAX_RECONNECTS;
  if (status !== 'PENDING' && status !== 'IN_PROGRESS') return 0;
  return Math.max(0, DEFENSE_MAX_RECONNECTS - Math.max(0, sessionsUsed - 1));
}

/** Lista blanca de resaltados de una sesión: preguntas elegidas, archivos y secciones. */
export function redeemWhitelist(
  mode: DefenseMode,
  questions: readonly DefenseQuestion[],
  files: readonly { path: string; lines: number }[],
  sections: readonly DefenseBankSection[],
): VoiceRedeemDefense {
  return {
    mode,
    questions: questions.map((q) => ({
      id: q.id,
      anchor:
        q.anchor.kind === 'code'
          ? {
              kind: 'code' as const,
              path: q.anchor.path,
              startLine: q.anchor.startLine,
              endLine: q.anchor.endLine,
            }
          : { kind: 'evidence' as const, ref: q.anchor.ref },
    })),
    files: mode === 'code' ? files.map((f) => ({ path: f.path, lines: f.lines })) : [],
    refs: mode === 'evidence' ? sections.map((s) => s.ref) : [],
  };
}

/**
 * Revalida un resaltado reportado por el gateway contra la lista blanca de la sesión (la misma
 * regla que aplica el gateway antes de relayarlo). La API nunca confía en lo que reporta.
 */
export function isAllowedHighlight(h: DefenseHighlightInput, defense: VoiceRedeemDefense): boolean {
  const question = defense.questions.find((q) => q.id === h.questionId);
  if (question === undefined) return false;
  if (h.kind === 'code') {
    if (defense.mode !== 'code') return false;
    const file = defense.files.find((f) => f.path === h.path);
    if (file === undefined) return false;
    const anchor = question.anchor;
    if (anchor.kind === 'code' && anchor.path === h.path) {
      return h.startLine >= anchor.startLine && h.endLine <= anchor.endLine;
    }
    return h.endLine <= file.lines;
  }
  if (defense.mode !== 'evidence') return false;
  const isAnchor = question.anchor.kind === 'evidence' && question.anchor.ref === h.ref;
  return isAnchor || defense.refs.includes(h.ref);
}

interface BankRow {
  id: string;
  interviewId: string;
  status: DefenseBankView['status'];
  attempt: number;
  mode: string;
  personaKind: string;
  questions: unknown;
  snapshotFiles: unknown;
  snapshotKey: string | null;
  headSha: string | null;
  promptRef: string | null;
  provider: string | null;
  model: string | null;
  aiCallIds: string[];
  discarded: number;
  failureReason: string | null;
  generatedAt: Date | null;
  updatedAt: Date;
}

const bankSelect = {
  id: true,
  interviewId: true,
  status: true,
  attempt: true,
  mode: true,
  personaKind: true,
  questions: true,
  snapshotFiles: true,
  snapshotKey: true,
  headSha: true,
  promptRef: true,
  provider: true,
  model: true,
  aiCallIds: true,
  discarded: true,
  failureReason: true,
  generatedAt: true,
  updatedAt: true,
} as const;

/**
 * F6 · Defensa por voz: estado y ticket del candidato, snapshot de solo lectura durante su propia
 * sesión, canje (lo llama BehavioralService cuando la sesión es de la ronda DEFENSE), resaltados
 * revalidados al cierre y vistas del reclutador. Toda consulta va con el contexto de empresa (RLS).
 */
@Injectable()
export class DefenseService {
  constructor(
    private readonly db: DbService,
    private readonly tickets: VoiceTicketService,
    private readonly storage: StorageService,
    private readonly banks: DefenseBankProcessor,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private get voiceQuotaMs(): number {
    return this.env.ORG_VOICE_MINUTES_PER_DAY * 60_000;
  }

  // ------------------------------------------------------------------------------------------
  // Candidato
  // ------------------------------------------------------------------------------------------

  async candidateStatus(claims: CandidateClaims): Promise<DefenseCandidateStatus> {
    return this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw unauthorized('Invalid or expired session');
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interview.id },
        select: {
          job: {
            select: {
              template: true,
              category: true,
              defensePersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
          defenseBank: { select: { status: true } },
        },
      });
      const round = await tx.round.findUnique({
        where: { interviewId_type: { interviewId: interview.id, type: 'DEFENSE' } },
        select: { id: true, status: true },
      });
      const sessionsUsed =
        round === null
          ? 0
          : await tx.voiceSession.count({
              where: { roundId: round.id, status: { in: ['ACTIVE', 'ENDED'] } },
            });
      let state: DefenseCandidateState;
      if (interview.status === 'EVALUATING' || interview.status === 'COMPLETED')
        state = 'COMPLETED';
      else if (interview.status !== 'DEFENSE') state = 'NOT_READY';
      else if (round?.status === 'IN_PROGRESS') state = 'IN_PROGRESS';
      else if (round !== null && round.status !== 'PENDING') state = 'COMPLETED';
      else if (row.defenseBank?.status === 'READY') state = 'READY';
      else if (row.defenseBank?.status === 'UNAVAILABLE') state = 'UNAVAILABLE';
      else state = 'PREPARING';
      const template: ChallengeTemplateKey = row.job.template;
      const persona = row.job.defensePersona;
      return {
        state,
        mode: defenseModeForTemplate(template),
        persona: { name: persona.name, role: persona.role, avatarUrl: persona.avatarUrl },
        personaKind: defensePersonaKindFor(row.job.category),
        targetMinutes: DEFENSE_TARGET_MINUTES,
        maxSeconds: DEFENSE_MAX_SECONDS,
        roundStatus: round?.status ?? null,
        reconnectsLeft: reconnectsLeft(round?.status ?? null, sessionsUsed),
      };
    });
  }

  /**
   * Ticket de voz de la defensa: entrevista en DEFENSE con el banco READY, y la ronda sin empezar
   * o en curso con reconexiones y tiempo. Crea la ronda (PENDING) si no existe.
   */
  async issueTicket(claims: CandidateClaims): Promise<VoiceTicketResponse> {
    const now = new Date();
    return this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw unauthorized('Invalid or expired session');
      if (interview.status !== 'DEFENSE') throw defenseNotAvailable();
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interview.id },
        select: {
          job: {
            select: {
              language: true,
              defensePersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
          defenseBank: { select: { status: true } },
        },
      });
      if (row.defenseBank?.status !== 'READY') throw defenseNotAvailable();

      let round = await tx.round.findUnique({
        where: { interviewId_type: { interviewId: interview.id, type: 'DEFENSE' } },
        select: { id: true, status: true, durationMs: true },
      });
      const usage = round === null ? null : await roundUsage(tx, round, now);
      if (round !== null && round.status !== 'PENDING') {
        if (round.status !== 'IN_PROGRESS' || usage === null) throw defenseNotAvailable();
        if (usage.sessionsUsed - 1 >= DEFENSE_MAX_RECONNECTS) {
          throw conflict('No reconnections left for this round');
        }
      }
      const roundRemainingMs = DEFENSE_MAX_MS - (usage?.usedMs ?? 0);
      if (roundRemainingMs < 1000) throw conflict('No time left in this round');
      const quotaRemainingMs = this.voiceQuotaMs - (await orgVoiceUsageMs(tx, now));
      if (quotaRemainingMs < 1000) throw voiceQuotaExceeded();

      if (round === null) {
        await tx.round.createMany({
          data: [{ organizationId: claims.orgId, interviewId: interview.id, type: 'DEFENSE' }],
          skipDuplicates: true,
        });
        round = await tx.round.findUniqueOrThrow({
          where: { interviewId_type: { interviewId: interview.id, type: 'DEFENSE' } },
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

  /**
   * Snapshot de solo lectura (código en el SHA entregado o secciones de su entrega). Solo durante
   * la sesión de defensa del propio candidato: entrevista en DEFENSE, ronda IN_PROGRESS y una
   * sesión de voz ACTIVE (ticket canjeado). Nunca expone el banco ni los puntos clave.
   */
  async snapshot(claims: CandidateClaims): Promise<DefenseSnapshot> {
    const source = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw unauthorized('Invalid or expired session');
      if (interview.status !== 'DEFENSE') throw defenseNotAvailable();
      const round = await tx.round.findUnique({
        where: { interviewId_type: { interviewId: interview.id, type: 'DEFENSE' } },
        select: { id: true, status: true },
      });
      if (round?.status !== 'IN_PROGRESS') throw defenseNotAvailable();
      const active = await tx.voiceSession.count({
        where: { roundId: round.id, status: 'ACTIVE' },
      });
      if (active === 0) throw defenseNotAvailable();
      const bank = await tx.defenseBank.findUnique({
        where: { interviewId: interview.id },
        select: { status: true, mode: true, snapshotKey: true, headSha: true },
      });
      if (bank?.status !== 'READY') throw defenseNotAvailable();
      if (bank.mode === 'code') {
        if (bank.snapshotKey === null) throw defenseNotAvailable();
        return { mode: 'code' as const, key: bank.snapshotKey };
      }
      return {
        mode: 'evidence' as const,
        items: await this.sectionsFor(tx, interview.id),
      };
    });
    if (source.mode === 'evidence') return { mode: 'evidence', items: source.items };
    const raw = new TextDecoder().decode(await this.storage.get(source.key));
    // Lo guardó el servidor, pero se revalida: el cliente solo recibe la forma del contrato.
    return defenseSnapshotSchema.parse(JSON.parse(raw));
  }

  // ------------------------------------------------------------------------------------------
  // Gateway (lo llama BehavioralService dentro de la transacción del canje)
  // ------------------------------------------------------------------------------------------

  /**
   * Canje de una sesión de la ronda DEFENSE: la sesión ya pasó de ISSUED a ACTIVE en esta misma
   * transacción. Arranca la ronda, arma `defense-interviewer@1` con las 3 preguntas elegidas y
   * devuelve la lista blanca de resaltados. Cualquier error revierte también el canje.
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
            aiAllowed: true,
            challenge: { select: { title: true } },
            defensePersona: { select: { name: true, personality: true, voice: true } },
          },
        },
        defenseBank: { select: bankSelect },
      },
    });
    if (interview.status !== 'DEFENSE') throw invalidTicket();
    const bank = interview.defenseBank;
    if (bank?.status !== 'READY') throw invalidTicket();
    const questions = selectedQuestions(bankQuestionsSchema.parse(bank.questions));
    if (questions.length === 0) throw invalidTicket();
    const mode = defenseModeSchema.parse(bank.mode);

    if (round.status === 'PENDING') {
      await tx.round.updateMany({
        where: { id: round.id, status: 'PENDING' },
        data: { status: 'IN_PROGRESS', startedAt: now },
      });
    } else if (round.status !== 'IN_PROGRESS') {
      throw invalidTicket();
    }
    const usage = await roundUsage(tx, round, now, claims.voiceSessionId);
    const roundRemainingMs = DEFENSE_MAX_MS - usage.usedMs;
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
    const sections = mode === 'evidence' ? await this.sectionsFor(tx, claims.interviewId) : [];
    const labels = new Map(sections.map((s) => [s.ref, s.label]));
    const files = snapshotFilesSchema.safeParse(bank.snapshotFiles);
    const job = interview.job;
    const prompt = buildDefenseInterviewerPrompt({
      language: job.language,
      persona: { name: job.defensePersona.name, personality: job.defensePersona.personality },
      personaKind: defensePersonaKindSchema.parse(bank.personaKind),
      category: job.category,
      organizationName: interview.organization.name,
      job: { title: job.title, level: job.level },
      challengeTitle: job.challenge?.title ?? job.title,
      mode,
      aiAllowed: job.aiAllowed,
      candidateName: interview.candidate.name,
      questions: questions.map((q) => ({
        id: q.id,
        order: q.order ?? 0,
        kind: q.kind,
        question: q.question,
        followUps: q.followUps,
        anchor:
          q.anchor.kind === 'code'
            ? {
                kind: 'code' as const,
                path: q.anchor.path,
                startLine: q.anchor.startLine,
                endLine: q.anchor.endLine,
              }
            : {
                kind: 'evidence' as const,
                ref: q.anchor.ref,
                label: labels.get(q.anchor.ref) ?? q.anchor.label,
              },
      })),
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
        roundType: 'DEFENSE',
        resumed,
        maxSeconds,
        promptRef: prompt.promptRef,
        bankAttempt: bank.attempt,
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
      roundType: 'DEFENSE',
      defense: redeemWhitelist(mode, questions, files.success ? files.data : [], sections),
    };
  }

  /**
   * Guarda la línea de tiempo de resaltados de una sesión que cierra (dentro de la transacción del
   * cierre). Cada resaltado se revalida contra el banco; los que no pasan se descartan. `atMs` pasa
   * a ser relativo a la ronda (desfase de la sesión). Devuelve cuántos se guardaron.
   */
  async storeHighlights(
    tx: Tx,
    args: {
      organizationId: string;
      interviewId: string;
      roundId: string;
      voiceSessionId: string;
      offsetMs: number;
      durationMs: number;
      highlights: readonly unknown[];
    },
  ): Promise<number> {
    if (args.highlights.length === 0) return 0;
    const bank = await tx.defenseBank.findUnique({
      where: { interviewId: args.interviewId },
      select: { mode: true, questions: true, snapshotFiles: true },
    });
    const parsedQuestions = bankQuestionsSchema.safeParse(bank?.questions);
    if (bank === null || !parsedQuestions.success) return 0;
    const mode = defenseModeSchema.parse(bank.mode);
    const files = snapshotFilesSchema.safeParse(bank.snapshotFiles);
    const sections = mode === 'evidence' ? await this.sectionsFor(tx, args.interviewId) : [];
    const whitelist = redeemWhitelist(
      mode,
      selectedQuestions(parsedQuestions.data),
      files.success ? files.data : [],
      sections,
    );
    const valid = args.highlights.flatMap((raw) => {
      const h = defenseHighlightInputSchema.safeParse(raw);
      if (!h.success || !isAllowedHighlight(h.data, whitelist)) return [];
      // Un resaltado después del fin de la sesión (más 1 min de holgura) no es creíble.
      if (h.data.atMs > args.durationMs + 60_000) return [];
      return [h.data];
    });
    if (valid.length === 0) return 0;
    const last = await tx.defenseHighlight.aggregate({
      _max: { seq: true },
      where: { roundId: args.roundId },
    });
    const firstSeq = (last._max.seq ?? -1) + 1;
    await tx.defenseHighlight.createMany({
      data: [...valid]
        .sort((a, b) => a.atMs - b.atMs)
        .map((h, i) => ({
          organizationId: args.organizationId,
          roundId: args.roundId,
          voiceSessionId: args.voiceSessionId,
          seq: firstSeq + i,
          questionId: h.questionId,
          kind: h.kind,
          path: h.kind === 'code' ? h.path : null,
          startLine: h.kind === 'code' ? h.startLine : null,
          endLine: h.kind === 'code' ? h.endLine : null,
          ref: h.kind === 'evidence' ? h.ref : null,
          atMs: args.offsetMs + h.atMs,
        })),
    });
    return valid.length;
  }

  /** Secciones de la entrega del candidato (modo evidence), desde la base. */
  private async sectionsFor(tx: Tx, interviewId: string): Promise<DefenseBankSection[]> {
    const row = await tx.interview.findUniqueOrThrow({
      where: { id: interviewId },
      select: {
        job: { select: { template: true } },
        deliverables: { select: { content: true }, take: 1 },
      },
    });
    const template: ChallengeTemplateKey = row.job.template;
    return submissionSections(template, row.deliverables[0]?.content ?? null);
  }

  // ------------------------------------------------------------------------------------------
  // Reclutador (contexto autenticado; todo se busca dentro de la empresa)
  // ------------------------------------------------------------------------------------------

  async bankView(interviewId: string): Promise<DefenseBankView> {
    return this.db.tenant(async (tx) => {
      const bank = await tx.defenseBank.findUnique({ where: { interviewId }, select: bankSelect });
      if (bank === null) throw notFound('Defense bank not found');
      return this.toView(tx, bank);
    });
  }

  /**
   * Regenera el banco (vuelve a gastar IA): solo con la entrevista en DEFENSE, el banco READY o
   * UNAVAILABLE, intentos disponibles y la sesión sin empezar. Vuelve a PENDING con attempt + 1.
   */
  async regenerate(auth: AuthContext, interviewId: string): Promise<DefenseBankView> {
    const result = await this.db.tenant(async (tx) => {
      const bank = await tx.defenseBank.findUnique({ where: { interviewId }, select: bankSelect });
      if (bank === null) throw notFound('Defense bank not found');
      const check = await this.regenerateBlocker(tx, bank);
      if (check !== null) throw conflict(check);
      const updated = await tx.defenseBank.updateMany({
        where: { id: bank.id, attempt: bank.attempt, status: { in: ['READY', 'UNAVAILABLE'] } },
        data: {
          status: 'PENDING',
          attempt: { increment: 1 },
          questions: [],
          snapshotKey: null,
          snapshotFiles: [],
          headSha: null,
          promptRef: null,
          provider: null,
          model: null,
          aiCallIds: [],
          discarded: 0,
          failureReason: null,
          generatedAt: null,
        },
      });
      if (updated.count !== 1) throw conflict('The defense bank changed, try again');
      // Un ticket emitido con el banco anterior ya no se puede canjear.
      const round = await tx.round.findUnique({
        where: { interviewId_type: { interviewId, type: 'DEFENSE' } },
        select: { id: true },
      });
      if (round !== null) {
        await tx.voiceSession.deleteMany({ where: { roundId: round.id, status: 'ISSUED' } });
      }
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'defense_bank.regenerate_requested',
        targetType: 'Interview',
        targetId: interviewId,
        before: { status: bank.status, attempt: bank.attempt },
        after: { status: 'PENDING', attempt: bank.attempt + 1 },
      });
      const fresh = await tx.defenseBank.findUniqueOrThrow({
        where: { id: bank.id },
        select: bankSelect,
      });
      return { view: await this.toView(tx, fresh), attempt: fresh.attempt, id: fresh.id };
    });
    try {
      await this.banks.enqueue(auth.orgId, result.id, result.attempt);
    } catch {
      throw new ApiError(503, 'internal', 'Could not enqueue the defense bank, try again later');
    }
    return result.view;
  }

  /** Motivo por el que no se puede regenerar (null si se puede). */
  private async regenerateBlocker(tx: Tx, bank: BankRow): Promise<string | null> {
    const interview = await tx.interview.findUniqueOrThrow({
      where: { id: bank.interviewId },
      select: { status: true },
    });
    if (interview.status !== 'DEFENSE') return 'The interview is not in the defense stage';
    if (bank.status !== 'READY' && bank.status !== 'UNAVAILABLE') {
      return 'The defense bank is being generated';
    }
    if (bank.attempt >= DEFENSE_BANK_MAX_ATTEMPTS) return 'No regenerations left';
    const round = await tx.round.findUnique({
      where: { interviewId_type: { interviewId: bank.interviewId, type: 'DEFENSE' } },
      select: { id: true, status: true },
    });
    if (round === null) return null;
    if (round.status !== 'PENDING') return 'The defense session already started';
    const used = await tx.voiceSession.count({
      where: { roundId: round.id, status: { in: ['ACTIVE', 'ENDED'] } },
    });
    return used > 0 ? 'The defense session already started' : null;
  }

  private async toView(tx: Tx, bank: BankRow): Promise<DefenseBankView> {
    const questions = bankQuestionsSchema.safeParse(bank.questions);
    const files = snapshotFilesSchema.safeParse(bank.snapshotFiles);
    return {
      id: bank.id,
      interviewId: bank.interviewId,
      status: bank.status,
      mode: defenseModeSchema.parse(bank.mode),
      personaKind: defensePersonaKindSchema.parse(bank.personaKind),
      attempt: bank.attempt,
      questions: questions.success ? questions.data : [],
      snapshot: { sha: bank.headSha, files: files.success ? files.data : [] },
      promptRef: bank.promptRef,
      provider: bank.provider,
      model: bank.model,
      aiCallIds: bank.aiCallIds,
      discarded: bank.discarded,
      failureReason: bank.failureReason,
      canRegenerate: (await this.regenerateBlocker(tx, bank)) === null,
      generatedAt: bank.generatedAt?.toISOString() ?? null,
      updatedAt: bank.updatedAt.toISOString(),
    };
  }

  async detail(interviewId: string): Promise<DefenseRoundDetail> {
    return this.db.tenant(async (tx) => {
      const round = await findDefenseRound(tx, interviewId);
      if (round === null) throw notFound('Defense round not found');
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: interviewId },
        select: {
          job: {
            select: {
              language: true,
              template: true,
              category: true,
              defensePersona: { select: { name: true, role: true, avatarUrl: true } },
            },
          },
          defenseBank: {
            select: { mode: true, personaKind: true, questions: true, promptRef: true },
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
      const highlights = await tx.defenseHighlight.findMany({
        where: { roundId: round.id },
        orderBy: { seq: 'asc' },
        select: {
          seq: true,
          questionId: true,
          kind: true,
          path: true,
          startLine: true,
          endLine: true,
          ref: true,
          atMs: true,
        },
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
        evaluation === null ? null : defenseEvaluationResultSchema.safeParse(evaluation.result);
      const bank = interview.defenseBank;
      const questions = bankQuestionsSchema.safeParse(bank?.questions);
      const template: ChallengeTemplateKey = interview.job.template;
      const persona = interview.job.defensePersona;
      return {
        roundId: round.id,
        status: round.status,
        startedAt: round.startedAt?.toISOString() ?? null,
        endedAt: round.endedAt?.toISOString() ?? null,
        durationMs: round.durationMs,
        persona: { name: persona.name, role: persona.role, avatarUrl: persona.avatarUrl },
        personaKind:
          bank === null
            ? defensePersonaKindFor(interview.job.category)
            : defensePersonaKindSchema.parse(bank.personaKind),
        mode: bank === null ? defenseModeForTemplate(template) : defenseModeSchema.parse(bank.mode),
        language: interview.job.language,
        sessions,
        hasRecording: recordings > 0,
        transcript: segments.flatMap((s, index) => {
          const speaker = speakerSchema.safeParse(s.speaker);
          return speaker.success
            ? [{ index, speaker: speaker.data, text: s.text, startMs: s.startMs, endMs: s.endMs }]
            : [];
        }),
        questions: (questions.success ? selectedQuestions(questions.data) : []).map((q) => ({
          id: q.id,
          order: q.order ?? 1,
          kind: q.kind,
          question: q.question,
        })),
        highlights: highlights.flatMap((h): DefenseHighlight[] => {
          if (h.kind === 'code' && h.path !== null && h.startLine !== null && h.endLine !== null) {
            return [
              {
                kind: 'code' as const,
                seq: h.seq,
                questionId: h.questionId,
                path: h.path,
                startLine: h.startLine,
                endLine: h.endLine,
                atMs: h.atMs,
              },
            ];
          }
          if (h.kind === 'evidence' && h.ref !== null) {
            return [
              {
                kind: 'evidence' as const,
                seq: h.seq,
                questionId: h.questionId,
                ref: h.ref,
                atMs: h.atMs,
              },
            ];
          }
          return [];
        }),
        score: round.score,
        evaluation:
          evaluation === null || result?.success !== true
            ? null
            : {
                result: result.data,
                provider: evaluation.provider,
                model: evaluation.model,
                promptRef: evaluation.promptRef,
                bankPromptRef: bank?.promptRef ?? null,
                discardedEvidence: evaluation.discardedEvidence,
                createdAt: evaluation.createdAt.toISOString(),
              },
      };
    });
  }

  /** URL firmada (5 min) de la grabación más reciente de la defensa. */
  async recordingUrl(auth: AuthContext, interviewId: string): Promise<SignedUrl> {
    const key = await this.db.tenant(async (tx) => {
      const round = await findDefenseRound(tx, interviewId);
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

function findDefenseRound(tx: Tx, interviewId: string) {
  return tx.round.findUnique({
    where: { interviewId_type: { interviewId, type: 'DEFENSE' } },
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
