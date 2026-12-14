import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AiError, type CodeReviewInput, type RubricCriterionInput } from '@hiremind/ai';
import {
  accountingCaseAnswersDraftSchema,
  assertTransition,
  auditCaseAnswersDraftSchema,
  caseEvidenceSignalsSchema,
  casePartSchema,
  challengeTemplateSourceSchema,
  codeReviewCommentSchema,
  generatedAccountingCaseSchema,
  generatedAuditCaseSchema,
  generatedHrCaseSchema,
  generatedProductCaseSchema,
  GRADE_EVENTS_MAX,
  GRADE_REVIEW_MAX_COMMENTS,
  GRADE_WEIGHTS,
  gradeDiffSchema,
  gradeEventSchema,
  gradePartSummarySchema,
  gradeSubmissionJobSchema,
  overallGradeScore,
  qaPartSchema,
  reviewPartSchema,
  rubricPartSchema,
  RUNNER_MAX_SECONDS,
  runnerResultSchema,
  seededBugSchema,
  staticPartSchema,
  staticSignalsSchema,
  testCaseResultSchema,
  testsPartSchema,
  userStorySchema,
  type ApiEnv,
  type ChallengeTemplateKey,
  type GradeDiff,
  type GradeEvent,
  type GradePartKey,
  type GradePartSummary,
  type GradeProgress,
  type GradeStep,
  type GradeSubmissionJob,
  type GradeView,
  type GradingSettings,
  type QaPart,
  type ReviewPart,
  type RubricPart,
  type RunnerOrgRepo,
  type RunnerRequest,
  type StaticPart,
  type StaticSignals,
  type TestsPart,
  type CasePart,
} from '@hiremind/shared';
import { decryptHiddenTests } from '@hiremind/shared/node';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import type { AuthContext } from '../auth/guards.js';
import { decryptCaseKey } from '../challenge/case/case-key.js';
import { scoreCaseAnswers } from '../challenge/case/case-scoring.js';
import { RUNNER_URL_TTL_SECONDS } from '../challenge/challenge-gen.processor.js';
import {
  assertRepoPath,
  gatewayForRepo,
  GitHubError,
  GitHubGateway,
  type ReviewCommentInput,
} from '../challenge/github/github.gateway.js';
import { qaBugViewsSchema } from '../challenge/qa-challenge.js';
import { RunnerUnavailableError, TestRunner } from '../challenge/runner/test-runner.js';
import { conflict, notFound } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Tx } from '../db/db.service.js';
import { DbService } from '../db/db.service.js';
import { DefenseBankProcessor } from '../defense/defense-bank.processor.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';
import {
  accountingWritingText,
  auditWritingText,
  hrDeliverableText,
  parseBugReportRows,
  productDeliverableText,
} from './deliverable-text.js';
import { buildGradeDiff } from './diff.js';
import { GradingAi, type GradingAiContext } from './grading-ai.js';
import { createRedactor, type Redactor } from './redact.js';
import {
  scoreBugReport,
  scoreCaseEvidence,
  scoreCoverage,
  scoreHiddenTests,
  scoreQa,
  scoreReview,
  scoreRubric,
  scoreStatic,
  signalLines,
  type HiddenTestRef,
  type QaBugRef,
  type RunMeta,
} from './scoring.js';
import { verifyBugMatches, verifyCodeReview, verifyHrGrade, verifyRubric } from './verify.js';

export const GRADE_SUBMISSION_JOB = 'grade_submission';
export const GRADE_SUBMISSION_ROUTE = 'grade-submission';
/** Intentos de la tarea (red, GitHub o runner caídos); la IA no se reintenta aquí. */
export const GRADE_SUBMISSION_ATTEMPTS = 6;
/** Arriendo de la calificación: una sola tarea la avanza a la vez. */
const LEASE_MS = 10 * 60_000;
/** Sin respuesta del runner pasado este tiempo, la corrida se da por perdida. */
export const GRADE_RUN_TIMEOUT_MS = (RUNNER_MAX_SECONDS + 180) * 1000;
/** Archivo del reporte de fallas en el repo del candidato (QA). */
const BUGS_FILE = 'BUGS.md';
const BUGS_FILE_MAX_CHARS = 64_000;
const PR_BASE_BRANCH = 'hiremind/base';
const PR_HEAD_BRANCH = 'hiremind/submission';

/** Otra tarea tiene el arriendo: se reintenta más tarde y nunca marca FAILED. */
export class GradeBusyError extends Error {
  constructor() {
    super('Grade is being processed by another task');
    this.name = 'GradeBusyError';
  }
}

/** Falla sin sentido reintentar (faltan artefactos del reto, llave, etc.). */
export class GradeConfigError extends Error {
  constructor(readonly reason: string) {
    super(`Grade cannot be computed: ${reason}`);
    this.name = 'GradeConfigError';
  }
}

/** Entrega a calificar; installationId/owner solo si el repo vive en la org de la empresa (F4.6). */
interface Submission {
  repo: string;
  base: string;
  head: string;
  installationId: bigint | null;
  owner: string | null;
}

const hiddenTestNamesSchema = z.array(
  z.object({ storyKey: z.string(), criterionKey: z.string(), name: z.string() }),
);

/** Lo que guarda ChallengeRun.results para una corrida GRADE (ver ChallengeService). */
export const storedGradeResultsSchema = z.object({
  tests: z.array(testCaseResultSchema),
  variants: runnerResultSchema.shape.variants,
  staticSignals: staticSignalsSchema.optional(),
});

type Template = ChallengeTemplateKey;
type Family = 'CODE' | 'DELIVERABLE' | 'CASE';

function familyOf(template: Template): Family {
  if (template === 'API' || template === 'FULLSTACK' || template === 'QA') return 'CODE';
  if (template === 'PRODUCT' || template === 'HR') return 'DELIVERABLE';
  return 'CASE';
}

const json = (
  value: Prisma.InputJsonValue | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull => value ?? Prisma.DbNull;

const parseOrNull = <T>(schema: z.ZodType<T>, value: unknown): T | null => {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

const aiErrorCode = (error: AiError): string => error.code;

/** Estado vacío de una parte con IA. */
function aiMeta(
  status: 'ok' | 'failed' | 'skipped',
  errorCode: string | null = null,
): {
  status: 'ok' | 'failed' | 'skipped';
  errorCode: string | null;
  promptRef: string | null;
  provider: string | null;
  model: string | null;
  discarded: number;
} {
  return { status, errorCode, promptRef: null, provider: null, model: null, discarded: 0 };
}

function emptyReview(status: 'failed' | 'skipped', errorCode: string | null = null): ReviewPart {
  return {
    ...aiMeta(status, errorCode),
    summary: null,
    dimensions: [],
    comments: [],
    inputTruncated: false,
    pullRequest: null,
  };
}

/** Puntajes por parte (lo que alimenta `parts` y el puntaje global). */
type PartScores = Partial<
  Record<GradePartKey, { score: number | null; status: GradePartSummary['status'] }>
>;

export function buildParts(template: Template, scores: PartScores): GradePartSummary[] {
  return Object.entries(GRADE_WEIGHTS[template]).map(([key, weight]) => {
    const part = scores[key as GradePartKey];
    return {
      key: key as GradePartKey,
      weight,
      score: part?.status === 'ok' ? part.score : null,
      status: part?.status ?? 'skipped',
    };
  });
}

interface Outcome {
  parts: GradePartSummary[];
  tests?: TestsPart | null;
  staticPart?: StaticPart | null;
  review?: ReviewPart | null;
  qa?: QaPart | null;
  rubric?: RubricPart | null;
  casePart?: CasePart | null;
  diff?: GradeDiff | null;
  promptVersions: string[];
  discarded: number;
  comments?: CommentDraft[];
}

type CommentDraft = Omit<ReviewPart['comments'][number], 'id' | 'postedToPr'>;

type GradeRow = NonNullable<Awaited<ReturnType<Tx['grade']['findUnique']>>>;

/**
 * F5 · Calificación. La tarea `grade_submission` avanza una máquina de estados idempotente:
 * PENDING -> RUNNING (con arriendo) -> READY | FAILED. CODE espera el callback del runner entre
 * pasos; cada tarea vieja (otro `attempt`) o resultado viejo (otro `runId`) se ignora.
 */
@Injectable()
export class GradingService implements OnModuleInit {
  private readonly logger = new Logger('Grading');
  private readonly redact: Redactor;

  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly runner: TestRunner,
    private readonly storage: StorageService,
    private readonly github: GitHubGateway,
    private readonly ai: GradingAi,
    private readonly defenseBanks: DefenseBankProcessor,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.redact = createRedactor([
      env.JWT_SECRET,
      env.INTERNAL_API_SECRET,
      env.RUNNER_SHARED_SECRET,
      env.GITHUB_WEBHOOK_SECRET,
      env.HIDDEN_TESTS_KEY,
      env.S3_SECRET_ACCESS_KEY,
      env.ANTHROPIC_API_KEY,
      env.GEMINI_API_KEY,
      env.GITHUB_APP_PRIVATE_KEY,
      env.GOOGLE_CLIENT_SECRET,
      env.SMTP_PASSWORD,
      env.EDGE_PROXY_SECRET,
    ]);
  }

  onModuleInit(): void {
    this.queue.register<GradeSubmissionJob>({
      name: GRADE_SUBMISSION_JOB,
      route: GRADE_SUBMISSION_ROUTE,
      schema: gradeSubmissionJobSchema,
      attempts: GRADE_SUBMISSION_ATTEMPTS,
      handle: (job) => this.process(job),
      isRetryable: (error) =>
        error instanceof GradeBusyError ||
        (error instanceof GitHubError ? error.retryable : !(error instanceof GradeConfigError)),
      onFailure: (job, error) =>
        error instanceof GradeBusyError ? Promise.resolve() : this.fail(job, failureReason(error)),
    });
  }

  // -------------------------------------------------------------------------------------------
  // Disparo
  // -------------------------------------------------------------------------------------------

  /**
   * Crea la calificación de una entrevista en GRADING (si no existe) y encola su tarea. Idempotente:
   * lo llaman los cierres del reto después de confirmar su transacción.
   */
  async ensureStarted(organizationId: string, interviewId: string): Promise<void> {
    const start = await this.db.asOrg(organizationId, (tx) =>
      this.createIfMissing(tx, organizationId, interviewId),
    );
    if (start !== null) await this.enqueue(organizationId, start.id, start.attempt, 'start');
  }

  private async createIfMissing(
    tx: Tx,
    organizationId: string,
    interviewId: string,
  ): Promise<{ id: string; attempt: number } | null> {
    const interview = await tx.interview.findUnique({
      where: { id: interviewId },
      select: {
        status: true,
        job: { select: { challenge: { select: { id: true, template: true } } } },
      },
    });
    const challenge = interview?.job.challenge;
    if (interview === null || challenge == null) return null;
    const existing = await tx.grade.findUnique({
      where: { interviewId },
      select: { id: true, attempt: true, status: true },
    });
    if (existing !== null) {
      return existing.status === 'PENDING' ? { id: existing.id, attempt: existing.attempt } : null;
    }
    if (interview.status !== 'GRADING') return null;
    const now = new Date();
    const event: GradeEvent = {
      seq: 1,
      at: now.toISOString(),
      step: 'queued',
      level: 'info',
      message: 'Grading queued',
    };
    await tx.grade.createMany({
      data: [
        {
          organizationId,
          interviewId,
          challengeId: challenge.id,
          template: challenge.template,
          events: [event],
          eventSeq: 1,
        },
      ],
      skipDuplicates: true,
    });
    const created = await tx.grade.findUniqueOrThrow({
      where: { interviewId },
      select: { id: true, attempt: true },
    });
    return created;
  }

  private enqueue(
    organizationId: string,
    gradeId: string,
    attempt: number,
    tag: 'start' | 'run' | 'timeout' | 'retry' | 'resume',
    runAt?: Date,
  ): Promise<void> {
    return this.queue.enqueue(
      GRADE_SUBMISSION_JOB,
      { organizationId, gradeId, attempt } satisfies GradeSubmissionJob,
      { dedupeKey: `grade-${gradeId}-${String(attempt)}-${tag}`, ...(runAt ? { runAt } : {}) },
    );
  }

  /**
   * Resultado de una corrida GRADE ya guardado por ChallengeService: si es la corrida vigente de
   * una calificación, encola el siguiente paso. Un resultado viejo (otro runId) no hace nada.
   */
  async onRunnerResult(organizationId: string, runId: string): Promise<void> {
    const grade = await this.db.asOrg(organizationId, async (tx) => {
      const row = await tx.grade.findFirst({
        where: { runId, status: { in: ['PENDING', 'RUNNING'] } },
        select: { id: true, attempt: true },
      });
      if (row !== null) {
        await pushEvent(tx, row.id, 'runner_completed', 'info', 'Runner finished');
      }
      return row;
    });
    if (grade !== null) await this.enqueue(organizationId, grade.id, grade.attempt, 'run');
  }

  // -------------------------------------------------------------------------------------------
  // Tarea
  // -------------------------------------------------------------------------------------------

  async process(job: GradeSubmissionJob): Promise<void> {
    const grade = await this.acquire(job);
    if (grade === null) return;
    let state: 'waiting' | 'done';
    try {
      state = await this.advance(grade);
    } finally {
      await this.release(job);
    }
    const waiting = state === 'waiting';
    // Carrera: el runner pudo responder mientras esta tarea tenía el arriendo.
    if (waiting && grade.runId !== null) {
      const done = await this.db.asOrg(job.organizationId, async (tx) => {
        const current = await tx.grade.findUnique({
          where: { id: job.gradeId },
          select: { runId: true },
        });
        if (current?.runId == null) return false;
        const run = await tx.challengeRun.findUnique({
          where: { id: current.runId },
          select: { outcome: true },
        });
        return run !== null && run.outcome !== 'PENDING';
      });
      if (done) await this.enqueue(job.organizationId, job.gradeId, job.attempt, 'resume');
    }
  }

  /** Toma el arriendo. null si la tarea es vieja o la calificación ya terminó. */
  private acquire(job: GradeSubmissionJob): Promise<GradeRow | null> {
    return this.db.asOrg(job.organizationId, async (tx) => {
      const current = await tx.grade.findUnique({ where: { id: job.gradeId } });
      if (current === null || current.attempt !== job.attempt) return null;
      if (current.status === 'READY' || current.status === 'FAILED') return null;
      const now = new Date();
      const taken = await tx.grade.updateMany({
        where: {
          id: job.gradeId,
          attempt: job.attempt,
          status: { in: ['PENDING', 'RUNNING'] },
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
        },
        data: {
          status: 'RUNNING',
          leaseUntil: new Date(now.getTime() + LEASE_MS),
          startedAt: current.startedAt ?? now,
        },
      });
      if (taken.count !== 1) throw new GradeBusyError();
      if (current.status === 'PENDING') {
        await tx.round.updateMany({
          where: { interviewId: current.interviewId, type: 'CHALLENGE', status: 'COMPLETED' },
          data: { status: 'EVALUATING' },
        });
      }
      return tx.grade.findUniqueOrThrow({ where: { id: job.gradeId } });
    });
  }

  private async release(job: GradeSubmissionJob): Promise<void> {
    await this.db.asOrg(job.organizationId, (tx) =>
      tx.grade.updateMany({
        where: { id: job.gradeId, attempt: job.attempt },
        data: { leaseUntil: null },
      }),
    );
  }

  private async advance(grade: GradeRow): Promise<'waiting' | 'done'> {
    const family = familyOf(grade.template);
    const outcome =
      family === 'CODE'
        ? await this.advanceCode(grade)
        : family === 'DELIVERABLE'
          ? await this.gradeDeliverable(grade)
          : await this.gradeCase(grade);
    if (outcome === 'waiting') return 'waiting';
    if (outcome === 'failed') return 'done';
    await this.finalize(grade, outcome);
    return 'done';
  }

  private correlation(grade: GradeRow): GradingAiContext {
    return {
      organizationId: grade.organizationId,
      correlationId: `grade:${grade.id}`,
      interviewId: grade.interviewId,
    };
  }

  private event(grade: GradeRow, step: GradeStep, level: GradeEvent['level'], message: string) {
    return this.db.asOrg(grade.organizationId, (tx) =>
      pushEvent(tx, grade.id, step, level, message),
    );
  }

  // -------------------------------------------------------------------------------------------
  // CODE (API, FULLSTACK, QA)
  // -------------------------------------------------------------------------------------------

  private async loadCode(grade: GradeRow) {
    return this.db.asOrg(grade.organizationId, async (tx) => {
      const challenge = await tx.challenge.findUniqueOrThrow({
        where: { id: grade.challengeId },
        select: {
          id: true,
          generation: true,
          title: true,
          businessContext: true,
          stories: true,
          hiddenTestNames: true,
          testsKey: true,
          referenceKey: true,
          bugsKey: true,
          qaBugs: true,
          templateSource: true,
        },
      });
      // F4.6: retos sobre el repo de la empresa. El runner necesita runtime + hiremind.yml fijados
      // y la referencia del snapshot (con la instalación de la empresa, aunque ya esté desconectada:
      // el repo del candidato tiene el código y no se vuelve a leer el de la empresa).
      const source = challengeTemplateSourceSchema.safeParse(challenge.templateSource);
      let orgRepo: RunnerOrgRepo | 'missing' | null = null;
      if (source.success && source.data.kind === 'org_repo') {
        const connection = await tx.githubConnection.findUnique({
          where: { id: source.data.connectionId },
          select: { installationId: true },
        });
        orgRepo =
          connection === null
            ? 'missing'
            : {
                runtime: source.data.runtime,
                config: source.data.config,
                source: {
                  installationId: Number(connection.installationId),
                  repoFullName: source.data.repoFullName,
                  commitSha: source.data.commitSha,
                },
              };
      }
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: grade.interviewId },
        select: {
          job: {
            select: { title: true, level: true, stack: true, aiAllowed: true, language: true },
          },
        },
      });
      const repo = await tx.candidateRepo.findUnique({
        where: { interviewId: grade.interviewId },
        select: {
          repoFullName: true,
          baseSha: true,
          submittedSha: true,
          installationId: true,
          owner: true,
        },
      });
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: grade.organizationId },
        select: { postReviewToPr: true },
      });
      return { challenge, job: interview.job, repo, postReviewToPr: org.postReviewToPr, orgRepo };
    });
  }

  private async advanceCode(grade: GradeRow): Promise<Outcome | 'waiting' | 'failed'> {
    const ctx = await this.loadCode(grade);
    const repo = ctx.repo;
    const submission =
      repo?.repoFullName != null &&
      repo.baseSha !== null &&
      repo.submittedSha !== null &&
      repo.submittedSha !== repo.baseSha
        ? {
            repo: repo.repoFullName,
            base: repo.baseSha,
            head: repo.submittedSha,
            installationId: repo.installationId,
            owner: repo.owner,
          }
        : null;
    if (submission === null) return this.scoreCode(grade, ctx, null, null);

    if (grade.runId === null || grade.runDispatchedAt === null) {
      await this.dispatch(grade, ctx, submission);
      return 'waiting';
    }
    const run = await this.db.asOrg(grade.organizationId, (tx) =>
      tx.challengeRun.findUniqueOrThrow({
        where: { id: grade.runId ?? '' },
        select: { id: true, outcome: true, errorCode: true, results: true, durationMs: true },
      }),
    );
    if (run.outcome === 'PENDING') {
      if (Date.now() - grade.runDispatchedAt.getTime() < GRADE_RUN_TIMEOUT_MS) return 'waiting';
      await this.fail(grade, 'runner_timeout');
      return 'failed';
    }
    // Falla de infraestructura del runner (no del código del candidato): no se califica con 0.
    if (run.outcome === 'ERROR' && run.errorCode === 'internal') {
      await this.fail(grade, 'runner_failed');
      return 'failed';
    }
    return this.scoreCode(grade, ctx, submission, run);
  }

  private async dispatch(
    grade: GradeRow,
    ctx: Awaited<ReturnType<GradingService['loadCode']>>,
    submission: Submission,
  ): Promise<void> {
    const { challenge } = ctx;
    if (challenge.testsKey === null) throw new GradeConfigError('challenge_artifacts_missing');
    // F4.6: sin la instalación de la empresa el contrato no se puede armar (conexión borrada).
    if (ctx.orgRepo === 'missing') throw new GradeConfigError('org_repo_connection_missing');
    let qa: Pick<RunnerRequest, 'referenceAppUrl' | 'variants'> = {};
    if (grade.template === 'QA') {
      if (challenge.referenceKey === null || challenge.bugsKey === null) {
        throw new GradeConfigError('challenge_artifacts_missing');
      }
      const bugs = await this.loadSeededBugs(challenge.id, challenge.bugsKey);
      qa = {
        referenceAppUrl: await this.storage.signedGetUrl(
          challenge.referenceKey,
          RUNNER_URL_TTL_SECONDS,
        ),
        variants: bugs.map((b) => ({ key: b.key, replacements: b.replacements })),
      };
    }
    const runId =
      grade.runId ??
      (await this.db.asOrg(grade.organizationId, async (tx) => {
        const run = await tx.challengeRun.create({
          data: {
            organizationId: grade.organizationId,
            challengeId: challenge.id,
            purpose: 'GRADE',
            generation: challenge.generation,
          },
          select: { id: true },
        });
        const updated = await tx.grade.updateMany({
          where: { id: grade.id, attempt: grade.attempt },
          data: { runId: run.id, baseSha: submission.base, headSha: submission.head },
        });
        if (updated.count !== 1) throw new GradeBusyError();
        return run.id;
      }));
    const request: RunnerRequest = {
      runId,
      challengeId: challenge.id,
      purpose: 'GRADE',
      template: grade.template,
      workspace: {
        kind: 'repo',
        fullName: submission.repo,
        sha: submission.head,
        ...(submission.installationId === null
          ? {}
          : { installationId: Number(submission.installationId) }),
      },
      baseSha: submission.base,
      hiddenTestsUrl: await this.storage.signedGetUrl(challenge.testsKey, RUNNER_URL_TTL_SECONDS),
      callbackUrl: `${this.callbackBase()}/internal/v1/runner/runs/${runId}/result`,
      ...qa,
      ...(ctx.orgRepo === null ? {} : { orgRepo: ctx.orgRepo }),
    };
    await this.runner.dispatch(request);
    const now = new Date();
    await this.db.asOrg(grade.organizationId, async (tx) => {
      await tx.grade.updateMany({
        where: { id: grade.id, attempt: grade.attempt },
        data: { runDispatchedAt: now },
      });
      await pushEvent(
        tx,
        grade.id,
        'runner_dispatched',
        'info',
        'Hidden tests dispatched to the runner',
      );
    });
    await this.enqueue(
      grade.organizationId,
      grade.id,
      grade.attempt,
      'timeout',
      new Date(now.getTime() + GRADE_RUN_TIMEOUT_MS),
    );
  }

  private callbackBase(): string {
    return this.env.API_PUBLIC_URL ?? `http://localhost:${String(this.env.API_PORT)}`;
  }

  private async loadSeededBugs(challengeId: string, bugsKey: string) {
    if (this.env.HIDDEN_TESTS_KEY === undefined) throw new GradeConfigError('hidden_key_missing');
    const blob = Buffer.from(await this.storage.get(bugsKey)).toString('utf8');
    const files = decryptHiddenTests(blob, this.env.HIDDEN_TESTS_KEY, challengeId);
    return files
      .map((f) => seededBugSchema.safeParse(JSON.parse(f.content)))
      .filter((p) => p.success)
      .map((p) => p.data)
      .sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  }

  private async scoreCode(
    grade: GradeRow,
    ctx: Awaited<ReturnType<GradingService['loadCode']>>,
    submission: Submission | null,
    run: {
      id: string;
      outcome: 'PENDING' | 'COMPLETED' | 'ERROR';
      errorCode: string | null;
      results: unknown;
      durationMs: number | null;
    } | null,
  ): Promise<Outcome> {
    const { challenge } = ctx;
    const results = run === null ? null : parseOrNull(storedGradeResultsSchema, run.results);
    const meta: RunMeta = {
      runId: run?.id ?? null,
      outcome:
        run === null
          ? 'error'
          : run.outcome === 'COMPLETED'
            ? 'completed'
            : run.errorCode === 'timeout'
              ? 'timeout'
              : 'error',
      errorCode: run === null ? 'no_submission' : run.errorCode,
      durationMs: run?.durationMs ?? null,
    };
    const signals: StaticSignals | null = results?.staticSignals ?? null;
    const staticScored = scoreStatic(signals);
    const scores: PartScores = {};
    const out: Outcome = {
      parts: [],
      promptVersions: [],
      discarded: 0,
      staticPart: staticScored.part,
    };
    scores.static = {
      score: staticScored.score,
      status: staticScored.score === null ? 'skipped' : 'ok',
    };
    const stories = parseOrNull(z.array(userStorySchema), challenge.stories) ?? [];
    let reviewTests: { name: string; status: 'passed' | 'failed' | 'skipped' }[];

    if (grade.template === 'QA') {
      const bugs: QaBugRef[] = (parseOrNull(qaBugViewsSchema, challenge.qaBugs) ?? []).map((b) => ({
        key: b.key,
        title: b.title,
        severity: b.severity,
        storyKey: b.storyKey,
        criterionKey: b.criterionKey,
      }));
      const qa = scoreQa(
        bugs,
        results === null
          ? null
          : {
              tests: results.tests,
              variants: results.variants,
              outcome: meta.outcome === 'completed' ? 'completed' : 'error',
            },
        meta,
      );
      scores.qaBugs = { score: qa.score, status: 'ok' };
      await this.event(
        grade,
        'tests_scored',
        'info',
        `Candidate tests caught ${String(qa.part.bugs.filter((b) => b.caught).length)}/${String(bugs.length)} seeded bugs`,
      );
      const report = await this.bugReport(grade, ctx, submission, bugs);
      scores.bugReport = { score: report.score, status: report.part.status };
      out.discarded += report.part.discarded;
      if (report.part.promptRef !== null) out.promptVersions.push(report.part.promptRef);
      out.qa = { ...qa.part, report: report.part };
      reviewTests = results?.tests.map((t) => ({ name: t.name, status: t.status })) ?? [];
    } else {
      const expected: HiddenTestRef[] =
        parseOrNull(hiddenTestNamesSchema, challenge.hiddenTestNames) ?? [];
      const tests = scoreHiddenTests(stories, expected, results, meta);
      scores.tests = { score: tests.score, status: 'ok' };
      out.tests = tests.part;
      reviewTests = tests.part.stories.flatMap((s) =>
        s.criteria.flatMap((c) => c.tests.map((t) => ({ name: t.name, status: t.status }))),
      );
      await this.event(
        grade,
        'tests_scored',
        'info',
        `Hidden tests: ${String(tests.part.passed)}/${String(tests.part.total)} passed`,
      );
      if (staticScored.score !== null) {
        await this.event(grade, 'static_scored', 'info', 'Static signals scored');
      }
    }

    // Code review del diff plantilla..SHA entregado.
    if (submission === null) {
      out.review = emptyReview('skipped', 'no_submission');
      scores.review = { score: null, status: 'skipped' };
    } else {
      const review = await this.review(grade, ctx, submission, {
        stories,
        tests: reviewTests,
        signals,
        staticPart: staticScored.part,
      });
      out.review = review.part;
      out.diff = review.diff;
      out.comments = review.comments;
      out.discarded += review.part.discarded;
      if (review.part.promptRef !== null) out.promptVersions.push(review.part.promptRef);
      scores.review = { score: review.score, status: review.part.status };
      if (review.part.status === 'ok' && review.score === null) scores.review.status = 'skipped';
    }
    out.parts = buildParts(grade.template, scores);
    return out;
  }

  private async review(
    grade: GradeRow,
    ctx: Awaited<ReturnType<GradingService['loadCode']>>,
    submission: Submission,
    input: {
      stories: CodeReviewInput['challenge']['stories'];
      tests: CodeReviewInput['tests'];
      signals: StaticSignals | null;
      staticPart: StaticPart;
    },
  ): Promise<{
    part: ReviewPart;
    score: number | null;
    diff: GradeDiff | null;
    comments: CommentDraft[];
  }> {
    let diff: GradeDiff;
    try {
      const files = await gatewayForRepo(this.github, submission).compareCommits(
        submission.repo,
        submission.base,
        submission.head,
      );
      diff = buildGradeDiff(files, submission.base, submission.head);
    } catch (error) {
      if (error instanceof GitHubError && !error.retryable) {
        await this.event(
          grade,
          'diff_fetched',
          'warn',
          'The diff could not be fetched from GitHub',
        );
        return {
          part: emptyReview('failed', 'diff_unavailable'),
          score: null,
          diff: null,
          comments: [],
        };
      }
      throw error;
    }
    await this.event(
      grade,
      'diff_fetched',
      'info',
      `Diff fetched: ${String(diff.files.length)} files${diff.truncated ? ' (truncated)' : ''}`,
    );
    if (diff.files.length === 0) {
      return { part: emptyReview('skipped', 'empty_diff'), score: null, diff, comments: [] };
    }
    const commits = input.signals?.commits?.status === 'ok' ? input.signals.commits.items : [];
    const { challenge, job } = ctx;
    const reviewInput: CodeReviewInput = {
      language: job.language,
      template: grade.template as CodeReviewInput['template'],
      job: { title: job.title, level: job.level, stack: job.stack },
      aiAllowed: job.aiAllowed,
      challenge: {
        title: challenge.title ?? '',
        businessContext: challenge.businessContext ?? '',
        stories: input.stories,
      },
      diff: { files: diff.files, truncated: diff.truncated, omitted: diff.omitted },
      tests: input.tests.slice(0, 200),
      signals: signalLines(input.signals, input.staticPart),
      commits: commits.map((c) => ({
        sha: c.sha,
        subject: c.subject,
        additions: c.additions,
        deletions: c.deletions,
      })),
    };
    await this.event(grade, 'ai_review', 'info', 'AI code review started');
    try {
      const result = await this.ai.codeReview(reviewInput, this.correlation(grade));
      const verified = verifyCodeReview(result.data, {
        diff,
        commits: commits.map((c) => ({ sha: c.sha, subject: c.subject })),
        testNames: new Set(input.tests.map((t) => t.name)),
      });
      const comments: CommentDraft[] = verified.comments
        .slice(0, GRADE_REVIEW_MAX_COMMENTS)
        .map((c) => ({
          path: c.path,
          line: c.line,
          severity: c.severity,
          dimension: c.dimension,
          title: c.title,
          body: c.body,
          quote: c.quote,
          suggestion: c.suggestion ?? null,
        }));
      await this.event(
        grade,
        'ai_review',
        verified.discarded > 0 ? 'warn' : 'info',
        `AI review verified: ${String(comments.length)} comments kept, ${String(verified.discarded)} discarded`,
      );
      return {
        part: {
          status: 'ok',
          errorCode: null,
          promptRef: result.promptRef,
          provider: result.provider,
          model: result.model,
          discarded: verified.discarded,
          summary: verified.summary,
          dimensions: verified.dimensions,
          comments: [],
          inputTruncated: diff.truncated,
          pullRequest: null,
        },
        score: scoreReview(verified.dimensions),
        diff,
        comments,
      };
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      await this.event(
        grade,
        'ai_review',
        'error',
        `AI code review unavailable (${aiErrorCode(error)})`,
      );
      return {
        part: { ...emptyReview('failed', aiErrorCode(error)), inputTruncated: diff.truncated },
        score: null,
        diff,
        comments: [],
      };
    }
  }

  private async bugReport(
    grade: GradeRow,
    ctx: Awaited<ReturnType<GradingService['loadCode']>>,
    submission: Submission | null,
    bugs: readonly QaBugRef[],
  ): Promise<{ part: QaPart['report']; score: number | null }> {
    const empty = (found: boolean, rows = 0) => ({
      part: { ...aiMeta('ok'), found, rows, matches: [] },
      score: 0,
    });
    if (submission === null) return empty(false);
    let markdown: string | null;
    try {
      markdown = await gatewayForRepo(this.github, submission).getFileContent(
        submission.repo,
        BUGS_FILE,
        submission.head,
      );
    } catch (error) {
      if (error instanceof GitHubError && !error.retryable) {
        return {
          part: { ...aiMeta('failed', 'file_unavailable'), found: false, rows: 0, matches: [] },
          score: null,
        };
      }
      throw error;
    }
    if (markdown === null) return empty(false);
    // Texto del candidato (no confiable): se acota antes de parsear.
    const rows = parseBugReportRows(markdown.slice(0, BUGS_FILE_MAX_CHARS));
    if (rows.length === 0) return empty(true);
    const views = parseOrNull(qaBugViewsSchema, ctx.challenge.qaBugs) ?? [];
    try {
      const result = await this.ai.matchBugReport(
        {
          language: ctx.job.language,
          bugs: views.map((b) => ({
            key: b.key,
            title: b.title,
            description: b.description,
            storyKey: b.storyKey,
            criterionKey: b.criterionKey,
          })),
          rows,
        },
        this.correlation(grade),
      );
      const verified = verifyBugMatches(result.data, rows, new Set(bugs.map((b) => b.key)));
      await this.event(
        grade,
        'bug_report',
        'info',
        `BUGS.md: ${String(rows.length)} rows, ${String(verified.matches.filter((m) => m.bugKey !== null).length)} matched`,
      );
      return {
        part: {
          status: 'ok',
          errorCode: null,
          promptRef: result.promptRef,
          provider: result.provider,
          model: result.model,
          discarded: verified.discarded,
          found: true,
          rows: rows.length,
          matches: verified.matches,
        },
        score: scoreBugReport(verified.matches, bugs.length),
      };
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      await this.event(
        grade,
        'bug_report',
        'error',
        `BUGS.md matching unavailable (${aiErrorCode(error)})`,
      );
      return {
        part: {
          ...aiMeta('failed', aiErrorCode(error)),
          found: true,
          rows: rows.length,
          matches: [],
        },
        score: null,
      };
    }
  }

  // -------------------------------------------------------------------------------------------
  // DELIVERABLE (PRODUCT, HR)
  // -------------------------------------------------------------------------------------------

  private async loadRole(grade: GradeRow) {
    return this.db.asOrg(grade.organizationId, async (tx) => {
      const challenge = await tx.challenge.findUniqueOrThrow({
        where: { id: grade.challengeId },
        select: { id: true, productCase: true, roleCase: true, caseKeyCipher: true },
      });
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: grade.interviewId },
        select: { job: { select: { title: true, level: true, language: true } } },
      });
      const deliverable = await tx.deliverable.findUnique({
        where: { interviewId: grade.interviewId },
        select: { content: true, evidenceSignals: true },
      });
      return { challenge, job: interview.job, deliverable };
    });
  }

  private async gradeDeliverable(grade: GradeRow): Promise<Outcome> {
    const ctx = await this.loadRole(grade);
    const content = ctx.deliverable?.content ?? null;
    const base = (
      c: {
        title: string;
        businessContext: string;
        task: string;
        rubric: RubricCriterionInput[];
        expectedInsights: string[];
      },
      text: string,
    ) => ({
      language: ctx.job.language,
      job: { title: ctx.job.title, level: ctx.job.level },
      case: { title: c.title, businessContext: c.businessContext, task: c.task },
      rubric: c.rubric,
      expectedInsights: c.expectedInsights,
      text,
    });
    let rubric: RubricPart;
    if (grade.template === 'PRODUCT') {
      const productCase = parseOrNull(generatedProductCaseSchema, ctx.challenge.productCase);
      if (productCase === null) throw new GradeConfigError('challenge_case_invalid');
      const text = productDeliverableText(content);
      rubric = await this.rubric(
        grade,
        text,
        productCase.rubric,
        productCase.expectedInsights,
        null,
        (ai) =>
          ai.gradeProduct(base(productCase, text), this.correlation(grade)).then((r) => ({
            ...r,
            verified: verifyRubric(r.data, {
              text,
              rubric: productCase.rubric,
              expectedInsights: productCase.expectedInsights,
            }),
          })),
      );
    } else {
      const hrCase = parseOrNull(generatedHrCaseSchema, ctx.challenge.roleCase);
      if (hrCase === null) throw new GradeConfigError('challenge_case_invalid');
      const text = hrDeliverableText(content);
      rubric = await this.rubric(
        grade,
        text,
        hrCase.rubric,
        hrCase.expectedInsights,
        hrCase.traps,
        (ai) =>
          ai
            .gradeHr(
              { ...base(hrCase, text), managerRequest: hrCase.managerRequest, traps: hrCase.traps },
              this.correlation(grade),
            )
            .then((r) => ({
              ...r,
              verified: verifyHrGrade(r.data, {
                text,
                rubric: hrCase.rubric,
                expectedInsights: hrCase.expectedInsights,
                traps: hrCase.traps,
              }),
            })),
      );
    }
    const status = rubric.status;
    const scores: PartScores = {
      rubric: { score: scoreRubric(rubric.criteria), status },
      insights: { score: scoreCoverage(rubric.insights), status },
      ...(grade.template === 'HR'
        ? { traps: { score: scoreCoverage(rubric.traps ?? []), status } }
        : {}),
    };
    return {
      parts: buildParts(grade.template, scores),
      rubric,
      promptVersions: rubric.promptRef === null ? [] : [rubric.promptRef],
      discarded: rubric.discarded,
    };
  }

  /**
   * Rúbrica con IA y verificación de citas. Texto vacío: no se llama a la IA y todo queda en 0
   * (sin entrega no hay evidencia). Un AiError deja la parte FAILED (calificación parcial).
   */
  private async rubric(
    grade: GradeRow,
    text: string,
    criteria: readonly { key: string; title: string; weight: number }[],
    insights: readonly string[],
    traps: readonly { kind: 'BIAS' | 'LABOR_COMPLIANCE'; description: string }[] | null,
    call: (ai: GradingAi) => Promise<{
      promptRef: string;
      provider: string;
      model: string;
      verified: {
        summary: string | null;
        criteria: RubricPart['criteria'];
        insights: RubricPart['insights'];
        discarded: number;
        traps?: RubricPart['traps'];
        flags?: RubricPart['flags'];
      };
    }>,
  ): Promise<RubricPart> {
    const blank = (status: 'ok' | 'failed', errorCode: string | null = null): RubricPart => ({
      ...aiMeta(status, errorCode),
      summary: null,
      criteria: criteria.map((c) => ({
        key: c.key,
        title: c.title,
        weight: c.weight,
        level: null,
        justification: '',
        quotes: [],
      })),
      insights: insights.map((insight) => ({ insight, covered: false, quote: null })),
      traps:
        traps === null
          ? null
          : traps.map((t) => ({
              kind: t.kind,
              description: t.description,
              detected: false,
              quote: null,
            })),
      flags: traps === null ? null : [],
    });
    if (text.trim().length === 0) {
      await this.event(grade, 'rubric', 'warn', 'Nothing was submitted: the rubric scores 0');
      return blank('ok');
    }
    await this.event(grade, 'rubric', 'info', 'AI rubric grading started');
    try {
      const result = await call(this.ai);
      const v = result.verified;
      await this.event(
        grade,
        'rubric',
        v.discarded > 0 ? 'warn' : 'info',
        `Rubric verified: ${String(v.discarded)} unverified quotes discarded`,
      );
      return {
        status: 'ok',
        errorCode: null,
        promptRef: result.promptRef,
        provider: result.provider,
        model: result.model,
        discarded: v.discarded,
        summary: v.summary,
        criteria: v.criteria,
        insights: v.insights,
        traps: traps === null ? null : (v.traps ?? []),
        flags: traps === null ? null : (v.flags ?? []),
      };
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      await this.event(grade, 'rubric', 'error', `AI rubric unavailable (${aiErrorCode(error)})`);
      return blank('failed', aiErrorCode(error));
    }
  }

  // -------------------------------------------------------------------------------------------
  // CASE (ACCOUNTING, AUDIT)
  // -------------------------------------------------------------------------------------------

  private async gradeCase(grade: GradeRow): Promise<Outcome> {
    const ctx = await this.loadRole(grade);
    const kind = grade.template === 'ACCOUNTING' ? 'ACCOUNTING' : 'AUDIT';
    const caseData =
      kind === 'ACCOUNTING'
        ? parseOrNull(generatedAccountingCaseSchema, ctx.challenge.roleCase)
        : parseOrNull(generatedAuditCaseSchema, ctx.challenge.roleCase);
    if (caseData === null) throw new GradeConfigError('challenge_case_invalid');
    const content = ctx.deliverable?.content ?? null;
    const scores: PartScores = {};

    // Parte determinista con la clave oculta.
    const key = decryptCaseKey(
      ctx.challenge.caseKeyCipher,
      this.env.HIDDEN_TESTS_KEY,
      ctx.challenge.id,
    );
    const draft =
      kind === 'ACCOUNTING'
        ? (parseOrNull(accountingCaseAnswersDraftSchema, content) ?? {})
        : (parseOrNull(auditCaseAnswersDraftSchema, content) ?? {});
    const caseScore = key !== null && key.kind === kind ? scoreCaseAnswers(key, draft) : null;
    scores.caseKey =
      caseScore === null
        ? { score: null, status: 'failed' }
        : { score: caseScore.score, status: 'ok' };
    await this.event(
      grade,
      'case_scored',
      caseScore === null ? 'error' : 'info',
      caseScore === null
        ? 'The answer key is unavailable'
        : `Answer key score: ${String(caseScore.score)}`,
    );

    // Método en el Excel de trabajo.
    const evidence = parseOrNull(
      caseEvidenceSignalsSchema,
      ctx.deliverable?.evidenceSignals ?? null,
    );
    scores.caseEvidence = { score: scoreCaseEvidence(evidence), status: 'ok' };

    // Parte redactada.
    const text = kind === 'ACCOUNTING' ? accountingWritingText(content) : auditWritingText(content);
    const writing = await this.rubric(
      grade,
      text,
      caseData.rubric,
      caseData.expectedInsights,
      null,
      (ai) =>
        ai
          .gradeCaseWriting(
            {
              kind,
              language: ctx.job.language,
              job: { title: ctx.job.title, level: ctx.job.level },
              case: {
                title: caseData.title,
                businessContext: caseData.businessContext,
                task: caseData.task,
              },
              rubric: caseData.rubric,
              expectedInsights: caseData.expectedInsights,
              text,
            },
            this.correlation(grade),
          )
          .then((r) => ({
            ...r,
            verified: verifyRubric(r.data, {
              text,
              rubric: caseData.rubric,
              expectedInsights: caseData.expectedInsights,
            }),
          })),
    );
    scores.caseWriting = { score: scoreRubric(writing.criteria), status: writing.status };
    return {
      parts: buildParts(grade.template, scores),
      casePart: { key: caseScore, evidence, writing },
      promptVersions: writing.promptRef === null ? [] : [writing.promptRef],
      discarded: writing.discarded,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Cierre
  // -------------------------------------------------------------------------------------------

  private async finalize(grade: GradeRow, outcome: Outcome): Promise<void> {
    const partial = outcome.parts.some((p) => p.status === 'failed');
    const score = overallGradeScore(outcome.parts);
    const finished = await this.db.asOrg(grade.organizationId, async (tx) => {
      await lockGrade(tx, grade.id);
      const current = await tx.grade.findUniqueOrThrow({
        where: { id: grade.id },
        select: { attempt: true, status: true },
      });
      if (current.attempt !== grade.attempt || current.status !== 'RUNNING') return null;
      // Comentarios del intento (se rehacen si la tarea se repite).
      await tx.codeReviewComment.deleteMany({
        where: { gradeId: grade.id, attempt: grade.attempt },
      });
      if ((outcome.comments ?? []).length > 0) {
        await tx.codeReviewComment.createMany({
          data: (outcome.comments ?? []).map((c) => ({
            organizationId: grade.organizationId,
            gradeId: grade.id,
            attempt: grade.attempt,
            path: c.path,
            line: c.line,
            severity: c.severity,
            dimension: c.dimension,
            title: c.title.slice(0, 200),
            body: c.body.slice(0, 2000),
            quote: c.quote.slice(0, 500),
            suggestion: c.suggestion === null ? null : c.suggestion.slice(0, 2000),
          })),
        });
      }
      const aiCalls = await tx.aiCall.findMany({
        where: { correlationId: `grade:${grade.id}` },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });
      await tx.grade.update({
        where: { id: grade.id },
        data: {
          status: 'READY',
          partial,
          score,
          parts: outcome.parts,
          tests: json(outcome.tests),
          staticPart: json(outcome.staticPart),
          review: json(outcome.review),
          qa: json(outcome.qa),
          rubric: json(outcome.rubric),
          casePart: json(outcome.casePart),
          diff: json(outcome.diff),
          promptVersions: [...new Set(outcome.promptVersions)],
          aiCallIds: aiCalls.map((c) => c.id),
          discardedEvidence: outcome.discarded,
          failureReason: null,
          finishedAt: new Date(),
          leaseUntil: null,
        },
      });
      await tx.round.updateMany({
        where: { interviewId: grade.interviewId, type: 'CHALLENGE' },
        data: { status: 'EVALUATED', score },
      });
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: grade.interviewId },
        select: { status: true },
      });
      if (interview.status === 'GRADING') {
        assertTransition('GRADING', 'DEFENSE');
        await tx.interview.updateMany({
          where: { id: grade.interviewId, status: 'GRADING' },
          data: { status: 'DEFENSE' },
        });
      }
      await pushEvent(
        tx,
        grade.id,
        'finalized',
        partial ? 'warn' : 'info',
        partial ? 'Grade ready (partial: an AI part failed)' : 'Grade ready',
      );
      await audit(tx, {
        organizationId: grade.organizationId,
        actorId: null,
        action: 'grade.ready',
        targetType: 'Interview',
        targetId: grade.interviewId,
        after: { gradeId: grade.id, attempt: grade.attempt, score, partial },
      });
      await notifyInterview(tx, {
        organizationId: grade.organizationId,
        interviewId: grade.interviewId,
        type: 'GRADE_READY',
      });
      return true;
    });
    if (finished === true) {
      // F6: con la entrevista en DEFENSE se crea el banco de preguntas y se encola su generación.
      await this.defenseBanks
        .ensureBank(grade.organizationId, grade.interviewId)
        .catch((error: unknown) => {
          this.logger.error(
            `Could not start the defense bank (${error instanceof Error ? error.name : 'UnknownError'})`,
          );
        });
    }
    if (finished === true && outcome.review?.status === 'ok') {
      await this.postReview(grade).catch((error: unknown) => {
        this.logger.warn(
          `Could not post the review to the PR (${error instanceof Error ? error.name : 'UnknownError'})`,
        );
      });
    }
  }

  /** FAILED (sin más reintentos o con un error que no se arregla reintentando). */
  async fail(
    job: Pick<GradeSubmissionJob, 'organizationId' | 'attempt'> & { gradeId?: string; id?: string },
    reason: string,
  ): Promise<void> {
    const gradeId = job.gradeId ?? job.id ?? '';
    await this.db.asOrg(job.organizationId, async (tx) => {
      const exists = await tx.grade.findUnique({
        where: { id: gradeId },
        select: { interviewId: true },
      });
      if (exists === null) return;
      await lockGrade(tx, gradeId);
      const updated = await tx.grade.updateMany({
        where: { id: gradeId, attempt: job.attempt, status: { in: ['PENDING', 'RUNNING'] } },
        data: {
          status: 'FAILED',
          failureReason: reason.slice(0, 60),
          finishedAt: new Date(),
          leaseUntil: null,
        },
      });
      if (updated.count !== 1) return;
      await tx.round.updateMany({
        where: {
          interviewId: exists.interviewId,
          type: 'CHALLENGE',
          status: { in: ['COMPLETED', 'EVALUATING'] },
        },
        data: { status: 'FAILED' },
      });
      await pushEvent(tx, gradeId, 'failed', 'error', `Grading failed (${reason.slice(0, 60)})`);
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'grade.failed',
        targetType: 'Interview',
        targetId: exists.interviewId,
        after: { gradeId, attempt: job.attempt, reason: reason.slice(0, 60) },
      });
      await notifyInterview(tx, {
        organizationId: job.organizationId,
        interviewId: exists.interviewId,
        type: 'EVALUATION_FAILED',
        stage: 'grading',
      });
    });
  }

  /**
   * Publica el code review como PR en el repo del candidato (solo si la empresa lo activó).
   * Idempotente: una vez publicado (reviewPostedAt) no se repite; ramas y PR se reutilizan.
   */
  private async postReview(grade: GradeRow): Promise<void> {
    const ctx = await this.db.asOrg(grade.organizationId, async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: grade.organizationId },
        select: { postReviewToPr: true },
      });
      const row = await tx.grade.findUniqueOrThrow({
        where: { id: grade.id },
        select: { attempt: true, baseSha: true, headSha: true, reviewPostedAt: true, review: true },
      });
      const repo = await tx.candidateRepo.findUnique({
        where: { interviewId: grade.interviewId },
        select: {
          repoFullName: true,
          installationId: true,
          owner: true,
          defaultBranch: true,
          deliveryBranch: true,
        },
      });
      const comments = await tx.codeReviewComment.findMany({
        where: { gradeId: grade.id, attempt: row.attempt },
        orderBy: [{ path: 'asc' }, { line: 'asc' }],
      });
      return { org, row, repo, comments };
    });
    const { row } = ctx;
    if (!ctx.org.postReviewToPr || row.reviewPostedAt !== null) return;
    if (ctx.repo?.repoFullName == null || row.baseSha === null || row.headSha === null) return;
    const repo = ctx.repo.repoFullName;
    const github = gatewayForRepo(this.github, ctx.repo);
    const review = parseOrNull(reviewPartSchema, row.review);
    // Solo rutas que la App acepta (el resto queda en la vista de HireMind).
    const postable = ctx.comments.filter((c) => {
      try {
        assertRepoPath(c.path);
        return true;
      } catch {
        return false;
      }
    });
    try {
      // Repos con rama de entrega: la reseña va en el PR PROPIO del candidato (`solution` -> main),
      // que se reutiliza si ya existe. Repos anteriores: el par de ramas propias de HireMind.
      const own = ctx.repo.deliveryBranch;
      const headBranch = own ?? PR_HEAD_BRANCH;
      const baseBranch = own === null ? PR_BASE_BRANCH : (ctx.repo.defaultBranch ?? 'main');
      if (own === null) {
        await github.ensureBranch(repo, PR_BASE_BRANCH, row.baseSha);
        await github.ensureBranch(repo, PR_HEAD_BRANCH, row.headSha);
      }
      const pull = await github.findOrCreatePullRequest(repo, {
        head: headBranch,
        base: baseBranch,
        title: 'HireMind code review',
        body: 'Automated code review of the submitted challenge (template commit vs submitted commit).',
      });
      const comments: ReviewCommentInput[] = postable.map((c) => ({
        path: c.path,
        line: c.line,
        body: [
          `**[${c.severity}] ${c.title}**`,
          '',
          c.body,
          ...(c.suggestion === null ? [] : ['', 'Suggestion:', '```', c.suggestion, '```']),
        ].join('\n'),
      }));
      await github.createReview(repo, pull.number, {
        commitId: row.headSha,
        body: review?.summary ?? 'HireMind code review',
        comments,
      });
      await this.db.asOrg(grade.organizationId, async (tx) => {
        await tx.grade.updateMany({
          where: { id: grade.id, reviewPostedAt: null },
          data: { prNumber: pull.number, prUrl: pull.htmlUrl, reviewPostedAt: new Date() },
        });
        if (postable.length > 0) {
          await tx.codeReviewComment.updateMany({
            where: { id: { in: postable.map((c) => c.id) } },
            data: { postedToPr: true },
          });
        }
        await pushEvent(
          tx,
          grade.id,
          'pr_posted',
          'info',
          `Review posted to pull request #${String(pull.number)}`,
        );
      });
    } catch (error) {
      if (!(error instanceof GitHubError)) throw error;
      await this.event(
        grade,
        'pr_posted',
        'warn',
        `The review could not be posted to GitHub (${error.reason.slice(0, 40)})`,
      );
    }
  }

  // -------------------------------------------------------------------------------------------
  // Reclutador
  // -------------------------------------------------------------------------------------------

  async view(interviewId: string): Promise<GradeView> {
    const view = await this.db.tenant(async (tx) => {
      const grade = await tx.grade.findUnique({ where: { interviewId } });
      if (grade === null) return null;
      const comments = await tx.codeReviewComment.findMany({
        where: { gradeId: grade.id, attempt: grade.attempt },
        orderBy: [{ path: 'asc' }, { line: 'asc' }, { createdAt: 'asc' }],
      });
      return toView(grade, comments);
    });
    if (view === null) throw notFound('Grade not found');
    return view;
  }

  async progress(interviewId: string, after: number | undefined): Promise<GradeProgress> {
    const row = await this.db.tenant(async (tx) => {
      const grade = await tx.grade.findUnique({
        where: { interviewId },
        select: { status: true, partial: true, events: true, eventSeq: true, runId: true },
      });
      if (grade === null) return null;
      const run =
        grade.runId === null
          ? null
          : await tx.challengeRun.findUnique({
              where: { id: grade.runId },
              select: { logTail: true },
            });
      return { grade, logTail: run?.logTail ?? '' };
    });
    if (row === null) throw notFound('Grade not found');
    const events = (parseOrNull(z.array(gradeEventSchema), row.grade.events) ?? []).filter(
      (e) => after === undefined || e.seq > after,
    );
    return {
      status: row.grade.status,
      partial: row.grade.partial,
      events,
      logTail: this.redact(row.logTail),
      cursor: events.at(-1)?.seq ?? after ?? 0,
    };
  }

  /**
   * Reintento del reclutador: FAILED o READY parcial -> nuevo intento (las tareas viejas quedan
   * descartadas por `attempt`). Una entrevista en GRADING sin calificación (anterior a F5 o cuyo
   * encolado se perdió) la crea aquí. 409 en cualquier otro estado.
   */
  async retry(auth: AuthContext, interviewId: string): Promise<GradeView> {
    const start = await this.db.tenant(async (tx) => {
      const interview = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { id: true },
      });
      if (interview === null) throw notFound('Interview not found');
      const existing = await tx.grade.findUnique({ where: { interviewId }, select: { id: true } });
      if (existing === null) {
        const created = await this.createIfMissing(tx, auth.orgId, interviewId);
        if (created === null) throw conflict('The interview is not waiting for a grade');
        return created;
      }
      await lockGrade(tx, existing.id);
      const grade = await tx.grade.findUniqueOrThrow({ where: { id: existing.id } });
      const retryable = grade.status === 'FAILED' || (grade.status === 'READY' && grade.partial);
      if (!retryable) throw conflict('Only a failed or partial grade can be retried');
      const attempt = grade.attempt + 1;
      // FAILED repite todo (incluida la corrida); READY parcial conserva la corrida y rehace la IA.
      const keepRun = grade.status === 'READY';
      await tx.grade.update({
        where: { id: grade.id },
        data: {
          status: 'PENDING',
          attempt,
          partial: false,
          score: null,
          parts: [],
          tests: Prisma.DbNull,
          staticPart: Prisma.DbNull,
          review: Prisma.DbNull,
          qa: Prisma.DbNull,
          rubric: Prisma.DbNull,
          casePart: Prisma.DbNull,
          diff: Prisma.DbNull,
          discardedEvidence: 0,
          failureReason: null,
          leaseUntil: null,
          startedAt: null,
          finishedAt: null,
          ...(keepRun ? {} : { runId: null, runDispatchedAt: null }),
        },
      });
      if (grade.status === 'FAILED') {
        await tx.round.updateMany({
          where: { interviewId, type: 'CHALLENGE', status: 'FAILED' },
          data: { status: 'COMPLETED' },
        });
      }
      await pushEvent(
        tx,
        grade.id,
        'queued',
        'info',
        `Grading retried (attempt ${String(attempt)})`,
      );
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'grade.retried',
        targetType: 'Interview',
        targetId: interviewId,
        before: { status: grade.status, attempt: grade.attempt },
        after: { attempt },
      });
      return { id: grade.id, attempt };
    });
    await this.enqueue(auth.orgId, start.id, start.attempt, 'retry');
    return this.view(interviewId);
  }

  async settings(): Promise<GradingSettings> {
    const org = await this.db.tenant(async (tx) => {
      const store = await tx.organization.findFirst({ select: { postReviewToPr: true } });
      return store;
    });
    if (org === null) throw notFound('Organization not found');
    return { postReviewToPr: org.postReviewToPr };
  }

  async updateSettings(auth: AuthContext, body: GradingSettings): Promise<GradingSettings> {
    await this.db.tenant(async (tx) => {
      const before = await tx.organization.findFirstOrThrow({ select: { postReviewToPr: true } });
      await tx.organization.updateMany({ data: { postReviewToPr: body.postReviewToPr } });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'settings.grading.updated',
        targetType: 'Organization',
        targetId: auth.orgId,
        before,
        after: body,
      });
    });
    return { postReviewToPr: body.postReviewToPr };
  }
}

function failureReason(error: unknown): string {
  if (error instanceof GradeConfigError) return error.reason;
  if (error instanceof RunnerUnavailableError) return 'runner_unavailable';
  if (error instanceof GitHubError) return 'github_unavailable';
  return 'internal';
}

/** Bloquea la fila de la calificación (eventos, cierre y reintento se serializan aquí). */
async function lockGrade(tx: Tx, gradeId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "Grade" WHERE "id" = ${gradeId}::uuid FOR UPDATE`;
}

/** Agrega un evento de progreso (mensajes fijos de la API, sin datos personales). */
async function pushEvent(
  tx: Tx,
  gradeId: string,
  step: GradeStep,
  level: GradeEvent['level'],
  message: string,
): Promise<void> {
  await lockGrade(tx, gradeId);
  const row = await tx.grade.findUnique({
    where: { id: gradeId },
    select: { events: true, eventSeq: true },
  });
  if (row === null) return;
  const events = parseOrNull(z.array(gradeEventSchema), row.events) ?? [];
  const seq = row.eventSeq + 1;
  events.push({ seq, at: new Date().toISOString(), step, level, message: message.slice(0, 300) });
  await tx.grade.update({
    where: { id: gradeId },
    data: { events: events.slice(-GRADE_EVENTS_MAX), eventSeq: seq },
  });
}

type CommentRow = Awaited<ReturnType<Tx['codeReviewComment']['findMany']>>[number];

/** Fila -> vista validada (las partes JSON que no parsean quedan en null). */
export function toView(grade: GradeRow, comments: readonly CommentRow[]): GradeView {
  const review = parseOrNull(reviewPartSchema, grade.review);
  const viewComments = comments
    .map((c) =>
      parseOrNull(codeReviewCommentSchema, {
        id: c.id,
        path: c.path,
        line: c.line,
        severity: c.severity,
        dimension: c.dimension,
        title: c.title,
        body: c.body,
        quote: c.quote,
        suggestion: c.suggestion,
        postedToPr: c.postedToPr,
      }),
    )
    .filter((c): c is NonNullable<typeof c> => c !== null);
  return {
    id: grade.id,
    interviewId: grade.interviewId,
    template: grade.template,
    status: grade.status,
    partial: grade.partial,
    attempt: grade.attempt,
    score: grade.score,
    parts: parseOrNull(z.array(gradePartSummarySchema), grade.parts) ?? [],
    tests: parseOrNull(testsPartSchema, grade.tests),
    static: parseOrNull(staticPartSchema, grade.staticPart),
    review:
      review === null
        ? null
        : {
            ...review,
            comments: viewComments,
            pullRequest:
              grade.prNumber !== null && grade.prUrl !== null
                ? { number: grade.prNumber, url: grade.prUrl }
                : null,
          },
    qa: parseOrNull(qaPartSchema, grade.qa),
    rubric: parseOrNull(rubricPartSchema, grade.rubric),
    case: parseOrNull(casePartSchema, grade.casePart),
    diff: parseOrNull(gradeDiffSchema, grade.diff),
    promptVersions: grade.promptVersions,
    aiCallIds: grade.aiCallIds,
    discardedEvidence: grade.discardedEvidence,
    failureReason: grade.failureReason,
    startedAt: grade.startedAt?.toISOString() ?? null,
    finishedAt: grade.finishedAt?.toISOString() ?? null,
    updatedAt: grade.updatedAt.toISOString(),
  };
}
