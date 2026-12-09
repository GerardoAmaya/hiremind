import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { AiError, behavioralEvalPrompt, promptRef, type AiService } from '@hiremind/ai';
import {
  behavioralCompetencySchema,
  behavioralEvaluationSchema,
  behavioralScore,
  effectiveTechnicalQuestionCount,
  evaluateRoundJobSchema,
  speakerSchema,
  type BehavioralEvaluation,
  type EvaluateRoundJob,
  type JobCategory,
  type Language,
} from '@hiremind/shared';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import { isRetryableAiFailure } from '../candidates/cv-profile.processor.js';
import { DbService } from '../db/db.service.js';
import { DEMO_AI, fixtureBehavioralEvaluation } from '../demo/demo-ai.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { verifyEvaluation, type VerifiableSegment } from './evidence.js';

export const BEHAVIORAL_EVAL_JOB = 'behavioral_eval';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/evaluate-behavioral-round. */
export const BEHAVIORAL_EVAL_ROUTE = 'evaluate-behavioral-round';
/** Intentos totales (Cloud Tasks o cola en proceso). */
export const BEHAVIORAL_EVAL_ATTEMPTS = 3;

const NO_ANSWERS: Record<Language, string> = {
  es: 'No se capturaron respuestas del candidato en esta ronda.',
  en: 'No candidate answers were captured in this round.',
};

/** Sin una sola intervención del candidato no se llama a la IA: no hay nada que evaluar. */
function emptyEvaluation(language: Language): BehavioralEvaluation {
  return {
    competencies: behavioralCompetencySchema.options.map((key) => ({
      key,
      score: null,
      rationale: NO_ANSWERS[language],
      evidence: [],
    })),
    stories: [],
    strengths: [],
    concerns: [],
    summary: NO_ANSWERS[language],
    recommendation: 'mixed',
  };
}

interface EvaluationInput {
  language: Language;
  job: {
    title: string;
    level: 'JUNIOR' | 'MID' | 'SENIOR';
    stack: string[];
    description: string;
    category: JobCategory;
    technicalQuestions: number;
  };
  segments: VerifiableSegment[];
}

/**
 * Evaluación STAR asíncrona de la ronda conductual (tarea `behavioral_eval`): Claude si hay key,
 * si no Gemini. Valida con Zod, verifica cada cita contra la transcripción y guarda el resultado.
 * Idempotente: si la ronda ya tiene evaluación, no hace nada.
 */
@Injectable()
export class BehavioralEvalProcessor implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly quota: AiQuotaService,
    @Inject(AI_SERVICE) private readonly ai: AiService,
    @Inject(AI_REQUESTS) private readonly requests: AiRequestBuilders,
    private readonly policy: OrgPolicyService,
  ) {}

  onModuleInit(): void {
    this.queue.register<EvaluateRoundJob>({
      name: BEHAVIORAL_EVAL_JOB,
      route: BEHAVIORAL_EVAL_ROUTE,
      schema: evaluateRoundJobSchema,
      attempts: BEHAVIORAL_EVAL_ATTEMPTS,
      handle: (job) => this.process(job),
      isRetryable: isRetryableAiFailure,
      onFailure: (job, error) => this.markFailed(job, error),
    });
  }

  /** Encola la evaluación. La generación hace el nombre de la tarea determinista (deduplica). */
  enqueue(organizationId: string, roundId: string, generation: number): Promise<void> {
    return this.queue.enqueue(
      BEHAVIORAL_EVAL_JOB,
      { organizationId, roundId } satisfies EvaluateRoundJob,
      { dedupeKey: `eval-${roundId}-${String(generation)}` },
    );
  }

  async process(job: EvaluateRoundJob): Promise<void> {
    const input = await this.db.asOrg(job.organizationId, async (tx) => {
      const round = await tx.round.findUnique({
        where: { id: job.roundId },
        select: {
          status: true,
          evaluation: { select: { id: true } },
          interview: {
            select: {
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
                },
              },
            },
          },
        },
      });
      // Borrada, ya evaluada o reencolada después de fallar: nada que hacer.
      if (round === null || round.evaluation !== null) return null;
      if (round.status !== 'COMPLETED' && round.status !== 'EVALUATING') return null;
      await tx.round.updateMany({
        where: { id: job.roundId, status: { in: ['COMPLETED', 'EVALUATING'] } },
        data: { status: 'EVALUATING' },
      });
      const rows = await tx.transcriptSegment.findMany({
        where: { roundId: job.roundId },
        orderBy: { seq: 'asc' },
        select: { speaker: true, text: true },
      });
      // La evaluación recibe la cantidad EFECTIVA (la lista escrita manda sobre el número).
      const { language, behavioralTechnicalQuestions, ...jobContext } = round.interview.job;
      return {
        language,
        job: {
          ...jobContext,
          technicalQuestions: effectiveTechnicalQuestionCount(
            behavioralTechnicalQuestions,
            jobContext.technicalQuestions,
          ),
        },
        segments: rows.flatMap((s) => {
          const speaker = speakerSchema.safeParse(s.speaker);
          return speaker.success ? [{ speaker: speaker.data, text: s.text }] : [];
        }),
      } satisfies EvaluationInput;
    });
    if (input === null) return;

    if (!input.segments.some((s) => s.speaker === 'candidate')) {
      await this.save(job, {
        evaluation: emptyEvaluation(input.language),
        discarded: 0,
        provider: 'none',
        model: 'none',
        promptRef: promptRef(behavioralEvalPrompt),
      });
      return;
    }

    // F8 · Demo sin gasto: la ronda en vivo de la demo se evalúa sin IA (citas reales, niveles fijos).
    if (await this.policy.isDemo(job.organizationId)) {
      const verified = verifyEvaluation(fixtureBehavioralEvaluation(input), input.segments);
      await this.save(job, {
        evaluation: verified.evaluation,
        discarded: verified.discarded,
        provider: DEMO_AI.provider,
        model: DEMO_AI.model,
        promptRef: 'fixture:demo-behavioral',
      });
      return;
    }

    await this.quota.assertAvailable(job.organizationId);
    const request = this.requests.behavioralEval(input);
    const result = await this.ai.runDetailed(request, { organizationId: job.organizationId });
    // AiService ya validó con el esquema; se revalida porque aquí se decide qué se guarda.
    const parsed = behavioralEvaluationSchema.safeParse(result.data);
    if (!parsed.success) throw new AiError('invalid_output', 'Evaluation failed validation');
    // Sin preguntas técnicas configuradas no hay señal técnica que guardar, aunque el modelo la traiga.
    const { technical, ...behavioralOnly } = parsed.data;
    const evaluation =
      input.job.technicalQuestions > 0 && technical !== undefined
        ? { ...behavioralOnly, technical }
        : behavioralOnly;
    const verified = verifyEvaluation(evaluation, input.segments);
    await this.save(job, {
      evaluation: verified.evaluation,
      discarded: verified.discarded,
      provider: result.provider,
      model: result.model,
      promptRef: request.promptRef,
    });
  }

  private async save(
    job: EvaluateRoundJob,
    outcome: {
      evaluation: BehavioralEvaluation;
      discarded: number;
      provider: string;
      model: string;
      promptRef: string;
    },
  ): Promise<void> {
    const score = behavioralScore(outcome.evaluation);
    await this.db.asOrg(job.organizationId, async (tx) => {
      const existing = await tx.evaluation.findUnique({
        where: { roundId: job.roundId },
        select: { id: true },
      });
      if (existing !== null) return;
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
      await tx.round.update({
        where: { id: job.roundId },
        data: { status: 'EVALUATED', score },
      });
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'round.evaluated',
        targetType: 'Round',
        targetId: job.roundId,
        after: {
          score,
          discardedEvidence: outcome.discarded,
          model: outcome.model,
          promptRef: outcome.promptRef,
        },
      });
    });
  }

  /** Sin más reintentos (cuota, tope, salida inválida o intentos agotados): FAILED y auditoría. */
  private async markFailed(job: EvaluateRoundJob, error: unknown): Promise<void> {
    const reason = error instanceof AiError ? error.code : 'internal_error';
    await this.db.asOrg(job.organizationId, async (tx) => {
      const updated = await tx.round.updateMany({
        where: { id: job.roundId, status: { in: ['COMPLETED', 'EVALUATING'] } },
        data: { status: 'FAILED' },
      });
      if (updated.count === 0) return;
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'round.evaluation_failed',
        targetType: 'Round',
        targetId: job.roundId,
        after: { status: 'FAILED', reason },
      });
      const round = await tx.round.findUnique({
        where: { id: job.roundId },
        select: { interviewId: true },
      });
      if (round !== null) {
        await notifyInterview(tx, {
          organizationId: job.organizationId,
          interviewId: round.interviewId,
          type: 'EVALUATION_FAILED',
          stage: 'behavioral',
        });
      }
    });
  }
}
