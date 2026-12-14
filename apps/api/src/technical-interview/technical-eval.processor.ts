import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AiError, promptRef, technicalEvalPrompt, type TechnicalEvalInput } from '@hiremind/ai';
import {
  evaluateRoundJobSchema,
  speakerSchema,
  technicalInterviewEvaluationSchema,
  technicalInterviewScore,
  type EvaluateRoundJob,
  type FrozenTechnicalQuestion,
  type Language,
  type TechnicalInterviewEvaluationResult,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import { isRetryableAiFailure } from '../candidates/cv-profile.processor.js';
import { DbService } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { ReportProcessor } from '../report/report.processor.js';
import { TechnicalAi } from './technical-ai.js';
import {
  notAskedTechnicalQuestion,
  verifyTechnicalEvaluation,
  type TechnicalSegment,
} from './technical-evidence.js';
import { frozenQuestions } from './technical-interview.service.js';

export const TECHNICAL_EVAL_JOB = 'technical_eval';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/evaluate-technical-round. */
export const TECHNICAL_EVAL_ROUTE = 'evaluate-technical-round';
export const TECHNICAL_EVAL_ATTEMPTS = 3;

const NO_ANSWERS: Record<Language, string> = {
  es: 'No se capturaron respuestas del candidato en la entrevista técnica.',
  en: 'No candidate answers were captured in the technical interview.',
};

interface EvalContext {
  interviewId: string;
  language: Language;
  questions: FrozenTechnicalQuestion[];
  segments: TechnicalSegment[];
  input: Omit<TechnicalEvalInput, 'segments' | 'questions'>;
}

/**
 * Modo TECHNICAL_INTERVIEW · Evaluación de la entrevista técnica (tarea `technical_eval`):
 * `technical-eval@1` califica cada pregunta congelada de 0 a 4 con la nota del reclutador como
 * guía. Valida con Zod, verifica cada cita contra el segmento del candidato (le agrega su
 * `startMs`), guarda la Evaluation de la ronda TECHNICAL con la versión del prompt y arranca el
 * informe. Idempotente: si la ronda ya tiene evaluación, no hace nada.
 */
@Injectable()
export class TechnicalEvalProcessor implements OnModuleInit {
  private readonly logger = new Logger('TechnicalEval');

  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly ai: TechnicalAi,
    private readonly reports: ReportProcessor,
  ) {}

  onModuleInit(): void {
    this.queue.register<EvaluateRoundJob>({
      name: TECHNICAL_EVAL_JOB,
      route: TECHNICAL_EVAL_ROUTE,
      schema: evaluateRoundJobSchema,
      attempts: TECHNICAL_EVAL_ATTEMPTS,
      handle: (job) => this.process(job),
      isRetryable: isRetryableAiFailure,
      onFailure: (job, error) => this.markFailed(job, error),
    });
  }

  enqueue(organizationId: string, roundId: string, generation: number): Promise<void> {
    return this.queue.enqueue(
      TECHNICAL_EVAL_JOB,
      { organizationId, roundId } satisfies EvaluateRoundJob,
      { dedupeKey: `technical-eval-${roundId}-${String(generation)}` },
    );
  }

  async process(job: EvaluateRoundJob): Promise<void> {
    const ctx = await this.load(job);
    if (ctx === null) return;
    const ids = ctx.questions.map((q) => q.id);

    if (!ctx.segments.some((s) => s.speaker === 'candidate')) {
      await this.save(job, ctx, {
        evaluation: {
          questions: ids.map((id) => notAskedTechnicalQuestion(id, ctx.language)),
          strengths: [],
          concerns: [],
          summary: NO_ANSWERS[ctx.language],
          recommendation: 'mixed',
        },
        discarded: 0,
        provider: 'none',
        model: 'none',
        promptRef: promptRef(technicalEvalPrompt),
      });
      return;
    }

    const result = await this.ai.evaluate(
      {
        ...ctx.input,
        questions: ctx.questions.map((q) => ({
          id: q.id,
          order: q.order,
          text: q.text,
          expectedPoints: q.expectedPoints,
        })),
        segments: ctx.segments.map((s) => ({ speaker: s.speaker, text: s.text })),
      },
      {
        organizationId: job.organizationId,
        correlationId: `technical-eval:${job.roundId}`,
        interviewId: ctx.interviewId,
      },
    );
    // Se revalida aunque el proveedor ya validó: la implementación fixture no pasa por AiService.
    const parsed = technicalInterviewEvaluationSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new AiError('invalid_output', 'Technical evaluation failed validation');
    }
    const verified = verifyTechnicalEvaluation(parsed.data, ctx.segments, ids, ctx.language);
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
              job: { select: { title: true, level: true, language: true, category: true } },
              technicalQuestionSet: { select: { questions: true } },
            },
          },
        },
      });
      if (round?.type !== 'TECHNICAL' || round.evaluation !== null) return null;
      if (round.status !== 'COMPLETED' && round.status !== 'EVALUATING') return null;
      const questions = frozenQuestions(round.interview.technicalQuestionSet?.questions);
      if (questions.length === 0) return null;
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
        questions,
        segments: rows.flatMap((s) => {
          const speaker = speakerSchema.safeParse(s.speaker);
          return speaker.success
            ? [{ speaker: speaker.data, text: s.text, startMs: s.startMs }]
            : [];
        }),
        input: {
          language: j.language,
          category: j.category,
          job: { title: j.title, level: j.level },
        },
      };
    });
  }

  private async save(
    job: EvaluateRoundJob,
    ctx: EvalContext,
    outcome: {
      evaluation: TechnicalInterviewEvaluationResult;
      discarded: number;
      provider: string;
      model: string;
      promptRef: string;
    },
  ): Promise<void> {
    const score = technicalInterviewScore(outcome.evaluation);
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
          type: 'TECHNICAL',
          score,
          discardedEvidence: outcome.discarded,
          model: outcome.model,
          promptRef: outcome.promptRef,
        },
      });
      return ctx.interviewId;
    });
    if (interviewId !== undefined) await this.startReport(job.organizationId, interviewId);
  }

  /** Con la entrevista técnica evaluada (o fallida) se arma el informe de la entrevista. */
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
        after: { type: 'TECHNICAL', status: 'FAILED', reason },
      });
      const round = await tx.round.findUniqueOrThrow({
        where: { id: job.roundId },
        select: { interviewId: true },
      });
      await notifyInterview(tx, {
        organizationId: job.organizationId,
        interviewId: round.interviewId,
        type: 'EVALUATION_FAILED',
        stage: 'technical',
      });
      return round.interviewId;
    });
    // El informe se arma igual, con la parte técnica faltante (renormalizada).
    if (interviewId !== undefined) await this.startReport(job.organizationId, interviewId);
  }
}
