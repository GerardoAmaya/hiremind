import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AiError, defenseEvalPrompt, promptRef, type DefenseEvalInput } from '@hiremind/ai';
import {
  defenseEvaluationSchema,
  defenseModeSchema,
  defensePersonaKindSchema,
  defenseQuestionSchema,
  defenseScore,
  evaluateRoundJobSchema,
  speakerSchema,
  type DefenseEvaluationResult,
  type DefenseQuestion,
  type EvaluateRoundJob,
  type Language,
} from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import { isRetryableAiFailure } from '../candidates/cv-profile.processor.js';
import { DbService } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { ReportProcessor } from '../report/report.processor.js';
import { selectedQuestions } from './anchors.js';
import { DefenseAi } from './defense-ai.js';
import {
  notAskedQuestion,
  verifyDefenseEvaluation,
  type DefenseSegment,
} from './defense-evidence.js';

export const DEFENSE_EVAL_JOB = 'defense_eval';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/evaluate-defense-round. */
export const DEFENSE_EVAL_ROUTE = 'evaluate-defense-round';
export const DEFENSE_EVAL_ATTEMPTS = 3;

const NO_ANSWERS: Record<Language, string> = {
  es: 'No se capturaron respuestas del candidato en la defensa.',
  en: 'No candidate answers were captured in the defense.',
};

export const bankQuestionsSchema = z.array(defenseQuestionSchema);

/** Etiqueta del ancla para el evaluador (ruta y rango, o título de la sección). */
export function anchorLabel(q: DefenseQuestion): string {
  return q.anchor.kind === 'code'
    ? `${q.anchor.path}:${String(q.anchor.startLine)}-${String(q.anchor.endLine)}`
    : q.anchor.label || q.anchor.ref;
}

interface EvalContext {
  interviewId: string;
  language: Language;
  aiAllowed: boolean;
  bankPromptRef: string | null;
  questions: DefenseQuestion[];
  segments: DefenseSegment[];
  input: Omit<DefenseEvalInput, 'segments' | 'questions'>;
}

/**
 * Evaluación de la defensa (tarea `defense_eval`): `defense-eval@1` sobre la transcripción y las 3
 * preguntas del banco con sus puntos clave. Valida con Zod, verifica cada cita contra el segmento
 * del candidato y guarda la Evaluation de la ronda DEFENSE (con la versión del prompt).
 * Idempotente: si la ronda ya tiene evaluación, no hace nada.
 */
@Injectable()
export class DefenseEvalProcessor implements OnModuleInit {
  private readonly logger = new Logger('DefenseEval');

  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly ai: DefenseAi,
    private readonly reports: ReportProcessor,
  ) {}

  onModuleInit(): void {
    this.queue.register<EvaluateRoundJob>({
      name: DEFENSE_EVAL_JOB,
      route: DEFENSE_EVAL_ROUTE,
      schema: evaluateRoundJobSchema,
      attempts: DEFENSE_EVAL_ATTEMPTS,
      handle: (job) => this.process(job),
      isRetryable: isRetryableAiFailure,
      onFailure: (job, error) => this.markFailed(job, error),
    });
  }

  enqueue(organizationId: string, roundId: string, generation: number): Promise<void> {
    return this.queue.enqueue(
      DEFENSE_EVAL_JOB,
      { organizationId, roundId } satisfies EvaluateRoundJob,
      { dedupeKey: `defense-eval-${roundId}-${String(generation)}` },
    );
  }

  async process(job: EvaluateRoundJob): Promise<void> {
    const ctx = await this.load(job);
    if (ctx === null) return;
    const refs = ctx.questions.map((q) => ({ id: q.id, keyPoints: q.keyPoints.length }));

    if (!ctx.segments.some((s) => s.speaker === 'candidate')) {
      await this.save(job, ctx, {
        evaluation: {
          questions: ctx.questions.map((q) => notAskedQuestion(q.id, ctx.language)),
          strengths: [],
          concerns: [],
          summary: NO_ANSWERS[ctx.language],
          recommendation: 'mixed',
        },
        discarded: 0,
        provider: 'none',
        model: 'none',
        promptRef: promptRef(defenseEvalPrompt),
      });
      return;
    }

    const result = await this.ai.evaluate(
      {
        ...ctx.input,
        questions: ctx.questions.map((q) => ({
          id: q.id,
          order: q.order ?? 0,
          kind: q.kind,
          question: q.question,
          keyPoints: q.keyPoints,
          anchorLabel: anchorLabel(q),
          excerpt: q.anchor.excerpt,
        })),
        segments: ctx.segments.map((s) => ({ speaker: s.speaker, text: s.text })),
      },
      {
        organizationId: job.organizationId,
        correlationId: `defense-eval:${job.roundId}`,
        interviewId: ctx.interviewId,
      },
    );
    const parsed = defenseEvaluationSchema.safeParse(result.data);
    if (!parsed.success)
      throw new AiError('invalid_output', 'Defense evaluation failed validation');
    const verified = verifyDefenseEvaluation(parsed.data, ctx.segments, refs, {
      language: ctx.language,
      aiAllowed: ctx.aiAllowed,
    });
    await this.save(job, ctx, {
      evaluation: verified.evaluation,
      discarded: verified.discarded,
      provider: result.provider,
      model: result.model,
      promptRef: result.promptRef,
    });
  }

  private load(job: EvaluateRoundJob): Promise<EvalContext | null> {
    return this.db.asOrg(job.organizationId, async (tx) => {
      const round = await tx.round.findUnique({
        where: { id: job.roundId },
        select: {
          type: true,
          status: true,
          interviewId: true,
          evaluation: { select: { id: true } },
          interview: {
            select: {
              job: { select: { title: true, level: true, language: true, aiAllowed: true } },
              defenseBank: {
                select: { questions: true, mode: true, personaKind: true, promptRef: true },
              },
            },
          },
        },
      });
      if (round?.type !== 'DEFENSE' || round.evaluation !== null) return null;
      if (round.status !== 'COMPLETED' && round.status !== 'EVALUATING') return null;
      const bank = round.interview.defenseBank;
      const parsed = bankQuestionsSchema.safeParse(bank?.questions);
      if (bank === null || !parsed.success) return null;
      await tx.round.updateMany({
        where: { id: job.roundId, status: { in: ['COMPLETED', 'EVALUATING'] } },
        data: { status: 'EVALUATING' },
      });
      const rows = await tx.transcriptSegment.findMany({
        where: { roundId: job.roundId },
        orderBy: { seq: 'asc' },
        select: { speaker: true, text: true, startMs: true },
      });
      const j = round.interview.job;
      return {
        interviewId: round.interviewId,
        language: j.language,
        aiAllowed: j.aiAllowed,
        bankPromptRef: bank.promptRef,
        questions: selectedQuestions(parsed.data),
        segments: rows.flatMap((s) => {
          const speaker = speakerSchema.safeParse(s.speaker);
          return speaker.success
            ? [{ speaker: speaker.data, text: s.text, startMs: s.startMs }]
            : [];
        }),
        input: {
          language: j.language,
          mode: defenseModeSchema.parse(bank.mode),
          personaKind: defensePersonaKindSchema.parse(bank.personaKind),
          aiAllowed: j.aiAllowed,
          job: { title: j.title, level: j.level },
        },
      };
    });
  }

  private async save(
    job: EvaluateRoundJob,
    ctx: EvalContext,
    outcome: {
      evaluation: DefenseEvaluationResult;
      discarded: number;
      provider: string;
      model: string;
      promptRef: string;
    },
  ): Promise<void> {
    const score = defenseScore(outcome.evaluation);
    const interviewId = await this.db.asOrg(job.organizationId, async (tx) => {
      const existing = await tx.evaluation.findUnique({
        where: { roundId: job.roundId },
        select: { id: true },
      });
      if (existing !== null) return undefined;
      await tx.evaluation.create({
        data: {
          organizationId: job.organizationId,
          roundId: job.roundId,
          result: outcome.evaluation,
          provider: outcome.provider,
          model: outcome.model,
          promptRef: outcome.promptRef,
          discardedEvidence: outcome.discarded,
        },
      });
      await tx.round.update({ where: { id: job.roundId }, data: { status: 'EVALUATED', score } });
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'round.evaluated',
        targetType: 'Round',
        targetId: job.roundId,
        after: {
          type: 'DEFENSE',
          score,
          discardedEvidence: outcome.discarded,
          model: outcome.model,
          promptRef: outcome.promptRef,
          bankPromptRef: ctx.bankPromptRef,
        },
      });
      return ctx.interviewId;
    });
    if (interviewId !== undefined) await this.startReport(job.organizationId, interviewId);
  }

  /** F7: con la defensa evaluada (o fallida) se arma el informe de la entrevista. */
  private async startReport(organizationId: string, interviewId: string): Promise<void> {
    await this.reports.ensureReport(organizationId, interviewId).catch((error: unknown) => {
      this.logger.error(
        `Could not start the report (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    });
  }

  private async markFailed(job: EvaluateRoundJob, error: unknown): Promise<void> {
    const reason = error instanceof AiError ? error.code : 'internal_error';
    const interviewId = await this.db.asOrg(job.organizationId, async (tx) => {
      const updated = await tx.round.updateMany({
        where: { id: job.roundId, status: { in: ['COMPLETED', 'EVALUATING'] } },
        data: { status: 'FAILED' },
      });
      if (updated.count === 0) return undefined;
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'round.evaluation_failed',
        targetType: 'Round',
        targetId: job.roundId,
        after: { type: 'DEFENSE', status: 'FAILED', reason },
      });
      const round = await tx.round.findUniqueOrThrow({
        where: { id: job.roundId },
        select: { interviewId: true },
      });
      await notifyInterview(tx, {
        organizationId: job.organizationId,
        interviewId: round.interviewId,
        type: 'EVALUATION_FAILED',
        stage: 'defense',
      });
      return round.interviewId;
    });
    // F7: el informe se arma igual, con la defensa como parte faltante (renormalizada).
    if (interviewId !== undefined) await this.startReport(job.organizationId, interviewId);
  }
}
