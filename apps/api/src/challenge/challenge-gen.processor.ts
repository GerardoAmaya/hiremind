import { randomInt } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AiError, type AiService } from '@hiremind/ai';
import {
  CHALLENGE_MAX_GENERATION_ATTEMPTS,
  challengeTemplateSourceSchema,
  generateChallengeJobSchema,
  generatedAccountingCaseSchema,
  generatedAuditCaseSchema,
  generatedChallengeSchema,
  generatedHrCaseSchema,
  generatedOrgRepoChallengeSchema,
  generatedOwnStoryTestsSchema,
  generatedProductCaseSchema,
  generatedQaChallengeSchema,
  type ApiEnv,
  type CaseAnswerKey,
  type ChallengeFailureDetail,
  type ChallengeTemplateKey,
  type GenerateChallengeJob,
  type GeneratedAccountingCase,
  type GeneratedAuditCase,
  type GeneratedChallenge,
  type GeneratedFile,
  type GeneratedOrgRepoChallenge,
  type GeneratedProductCase,
  type GeneratedQaChallenge,
  type OrgRepoTemplateSource,
  type RunnerOrgRepo,
  type RunnerPurpose,
  type RunnerRequest,
  type RunnerVariant,
  type SeededBug,
  type UserStory,
} from '@hiremind/shared';
import type { RoleCaseGenInput, StructuredRequest } from '@hiremind/ai';
import type { z } from 'zod';
import { encodeBundle, encryptHiddenTests } from '@hiremind/shared/node';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { audit } from '../audit/audit.js';
import { isRetryableAiFailure } from '../candidates/cv-profile.processor.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';
import {
  checkAccountingDataset,
  generateAccountingDataset,
  validateAccountingScenario,
} from './case/accounting-dataset.js';
import {
  checkAuditDataset,
  generateAuditDataset,
  validateAuditScenario,
} from './case/audit-dataset.js';
import { encryptCaseKey, FIXTURE_CASE_SEED } from './case/case-key.js';
import {
  buildAccountingWorkbook,
  buildAuditWorkbook,
  XLSX_CONTENT_TYPE,
} from './case/case-workbook.js';
import { validateGeneratedHrCase } from './case/role-cases.js';
import {
  loadSampleAccountingCase,
  loadSampleAuditCase,
  loadSampleChallenge,
  loadSampleHrCase,
  loadSampleProductCase,
  loadSampleQaChallenge,
  sampleName,
} from './challenge-samples.js';
import {
  type CodeTemplateKey,
  hiddenTestNames,
  isCodeTemplate,
  validateGeneratedChallenge,
} from './challenge-validation.js';
import { validateGeneratedProductCase } from './product-case.js';
import { applyBugs, qaBugViews, qaVariants, validateGeneratedQaChallenge } from './qa-challenge.js';
import { TestRunner } from './runner/test-runner.js';
import { GitHubError } from './github/github.gateway.js';
import { GithubConnectionService } from './org-repo/github-connection.service.js';
import {
  loadSampleOrgRepoChallenge,
  ORG_REPO_SAMPLE,
  OrgRepoSnapshotService,
} from './org-repo/org-repo-snapshot.service.js';
import {
  ownStoryTestsErrors,
  validateOrgRepoChallenge,
  validateReferenceWrites,
} from './org-repo/reference-files.js';
import {
  encodeFailureDetail,
  resolveOwnStories,
  storiesFailureDetail,
  storiesFileFromSnapshot,
} from './org-repo/own-stories.js';
import { hiddenTestFileCount } from './org-repo/hidden-tests.js';
import { OWN_TESTS_PROMPT_REF } from './org-repo/own-tests.js';
import { buildRepoContext } from './org-repo/repo-context.js';
import { SnapshotError, type SnapshotEntry } from './org-repo/tarball.js';

export const GENERATE_CHALLENGE_JOB = 'generate_challenge';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/generate-challenge. */
export const GENERATE_CHALLENGE_ROUTE = 'generate-challenge';
export const GENERATE_CHALLENGE_ATTEMPTS = 3;
/** Vida de las URLs firmadas que recibe el runner (instalación + tests caben de sobra). */
export const RUNNER_URL_TTL_SECONDS = 15 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Llaves de R2 de una generación: las arma el servidor solo con ids. */
export function challengeArtifactKeys(orgId: string, challengeId: string, generation: number) {
  if (!UUID.test(orgId) || !UUID.test(challengeId) || !Number.isInteger(generation)) {
    throw new Error('Invalid ids for challenge artifact keys');
  }
  const base = `orgs/${orgId}/challenges/${challengeId}/g${String(generation)}`;
  return {
    tests: `${base}/hidden-tests.enc`,
    reference: `${base}/reference.bundle`,
    template: `${base}/template.bundle`,
    // QA (F4.5): fallas sembradas cifradas (son la respuesta, como los tests).
    bugs: `${base}/bugs.enc`,
    // CASE (F4.5b): Excel del caso (lo descarga el candidato con URL firmada).
    workbook: `${base}/workbook.xlsx`,
  };
}

/** Bloquea la fila del reto: generación, callbacks del runner y reintentos se serializan aquí. */
export async function lockChallenge(tx: Tx, challengeId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "Challenge" WHERE "id" = ${challengeId}::uuid FOR UPDATE`;
}

/** failureReason de una generación cortada porque la vacante usa entrevista técnica por voz. */
export const TECHNICAL_INTERVIEW_SKIP_REASON = 'technical_interview_mode';

/**
 * Modo TECHNICAL_INTERVIEW: corta una generación pendiente (GENERATING -> FAILED) dentro de la
 * transacción del llamador, sin borrar nada de lo ya generado. La tarea encolada que llegue después
 * ve el estado y no llama a la IA. Devuelve true si cortó algo.
 */
export async function cancelPendingGeneration(
  tx: Tx,
  params: { organizationId: string; challengeId: string; actorId: string | null },
): Promise<boolean> {
  await lockChallenge(tx, params.challengeId);
  const updated = await tx.challenge.updateMany({
    where: { id: params.challengeId, status: 'GENERATING' },
    data: { status: 'FAILED', failureReason: TECHNICAL_INTERVIEW_SKIP_REASON },
  });
  if (updated.count !== 1) return false;
  await audit(tx, {
    organizationId: params.organizationId,
    actorId: params.actorId,
    action: 'challenge.generation_cancelled',
    targetType: 'Challenge',
    targetId: params.challengeId,
    after: { reason: TECHNICAL_INTERVIEW_SKIP_REASON },
  });
  return true;
}

/**
 * Siguiente intento tras un fallo (validación semántica o del runner), dentro de la transacción
 * del llamador y con el reto bloqueado. Devuelve la generación a encolar, o null si quedó FAILED.
 */
export async function nextAttemptOrFail(
  tx: Tx,
  challenge: { id: string; organizationId: string; attempt: number; generation: number },
  reason: string,
  feedback: string,
): Promise<number | null> {
  if (challenge.attempt < CHALLENGE_MAX_GENERATION_ATTEMPTS) {
    const updated = await tx.challenge.update({
      where: { id: challenge.id },
      data: {
        status: 'GENERATING',
        attempt: { increment: 1 },
        generation: { increment: 1 },
        lastFeedback: feedback,
      },
      select: { generation: true, attempt: true },
    });
    await audit(tx, {
      organizationId: challenge.organizationId,
      actorId: null,
      action: 'challenge.regenerating',
      targetType: 'Challenge',
      targetId: challenge.id,
      after: { reason, attempt: updated.attempt, generation: updated.generation },
    });
    return updated.generation;
  }
  await tx.challenge.update({
    where: { id: challenge.id },
    data: { status: 'FAILED', failureReason: reason, lastFeedback: feedback },
  });
  await audit(tx, {
    organizationId: challenge.organizationId,
    actorId: null,
    action: 'challenge.failed',
    targetType: 'Challenge',
    targetId: challenge.id,
    after: { reason, attempt: challenge.attempt },
  });
  return null;
}

/** Trabajo de la cola más la vacante (opcional) a la que se atribuye el gasto de IA. */
type AttributedJob = GenerateChallengeJob & { jobId?: string };

interface GenerationInput<T extends ChallengeTemplateKey = ChallengeTemplateKey> {
  template: T;
  attempt: number;
  lastFeedback: string | null;
  job: {
    title: string;
    level: 'JUNIOR' | 'MID' | 'SENIOR';
    stack: string[];
    description: string;
    language: 'es' | 'en';
    challengeMinutes: number;
    aiAllowed: boolean;
  };
}

/** Contenido listo para validar, con su origen (prompt y modelo, o la muestra). */
interface Produced<T = GeneratedChallenge> {
  generated: T;
  promptRef: string;
  provider: string;
  model: string;
}

/** CASE listo para guardar: escenario, clave derivada y Excel. */
interface BuiltCase {
  produced: Produced<GeneratedAccountingCase> | Produced<GeneratedAuditCase>;
  roleCase: GeneratedAccountingCase | GeneratedAuditCase;
  key: CaseAnswerKey;
  workbook: Buffer;
  stats: Record<string, number>;
}

interface DispatchPlan {
  runs: { id: string; purpose: RunnerPurpose; bundleKey: string; variants?: RunnerVariant[] }[];
  testsKey: string;
  /** F4.6: snapshot del repo de la empresa que el runner descarga en vez de la plantilla. */
  orgRepo?: RunnerOrgRepo;
}

/** Diagnóstico de reglas semánticas rotas, para regenerar. */
function semanticFeedback(errors: readonly string[]): string {
  return ['The previous attempt broke these rules:', ...errors.slice(0, 40).map((e) => `- ${e}`)]
    .join('\n')
    .slice(0, 6000);
}

/** Fallas cifradas: un archivo por falla (cada uno cabe en el tope de un archivo del paquete). */
function bugFiles(bugs: readonly SeededBug[]): GeneratedFile[] {
  return bugs.map((bug) => ({ path: `${bug.key}.json`, content: JSON.stringify(bug) }));
}

/**
 * Generación de un reto (tarea `generate_challenge`): Claude (Gemini de respaldo) produce el reto,
 * se valida con Zod y con reglas semánticas, se guardan los tests cifrados y la solución en R2 y
 * se piden dos corridas al runner (referencia y plantilla vacía). Cada fallo regenera con el error
 * como contexto hasta CHALLENGE_MAX_GENERATION_ATTEMPTS; luego FAILED.
 */
@Injectable()
export class ChallengeGenerationProcessor implements OnModuleInit {
  private readonly logger = new Logger('ChallengeGeneration');

  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly quota: AiQuotaService,
    private readonly storage: StorageService,
    private readonly runner: TestRunner,
    private readonly connections: GithubConnectionService,
    private readonly snapshots: OrgRepoSnapshotService,
    @Inject(AI_SERVICE) private readonly ai: AiService,
    @Inject(AI_REQUESTS) private readonly requests: AiRequestBuilders,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  onModuleInit(): void {
    this.queue.register<GenerateChallengeJob>({
      name: GENERATE_CHALLENGE_JOB,
      route: GENERATE_CHALLENGE_ROUTE,
      schema: generateChallengeJobSchema,
      attempts: GENERATE_CHALLENGE_ATTEMPTS,
      handle: (job) => this.process(job),
      isRetryable: isRetryableAiFailure,
      onFailure: (job, error) => this.markFailed(job, error),
    });
  }

  /** ¿Están la llave de los tests, el secreto del runner y el runner? */
  get ready(): boolean {
    return (
      this.env.HIDDEN_TESTS_KEY !== undefined &&
      this.env.RUNNER_SHARED_SECRET !== undefined &&
      this.runner.configured
    );
  }

  /** La generación hace el nombre de la tarea determinista (deduplica en Cloud Tasks). */
  enqueue(organizationId: string, challengeId: string, generation: number): Promise<void> {
    return this.queue.enqueue(
      GENERATE_CHALLENGE_JOB,
      { organizationId, challengeId, generation } satisfies GenerateChallengeJob,
      { dedupeKey: `chgen-${challengeId}-${String(generation)}` },
    );
  }

  async process(queued: GenerateChallengeJob): Promise<void> {
    let job: AttributedJob = queued;
    const input = await this.db.asOrg(job.organizationId, async (tx) => {
      const row = await tx.challenge.findUnique({
        where: { id: job.challengeId },
        select: {
          jobId: true,
          status: true,
          generation: true,
          attempt: true,
          templateSource: true,
          lastFeedback: true,
          job: {
            select: {
              title: true,
              level: true,
              stack: true,
              description: true,
              language: true,
              challengeMinutes: true,
              aiAllowed: true,
              evaluationMode: true,
            },
          },
        },
      });
      // Borrado, reencolado viejo o ya resuelto: nada que hacer.
      if (row === null || row.generation !== job.generation || row.status !== 'GENERATING') {
        return null;
      }
      // Modo TECHNICAL_INTERVIEW: la vacante cambió de modo después de encolar. Se vuelve a mirar
      // al correr y se corta sin llamar a la IA (ahorra tokens de pago).
      if (row.job.evaluationMode === 'TECHNICAL_INTERVIEW') {
        await cancelPendingGeneration(tx, {
          organizationId: job.organizationId,
          challengeId: job.challengeId,
          actorId: null,
        });
        return null;
      }
      const source = challengeTemplateSourceSchema.parse(row.templateSource);
      return {
        jobId: row.jobId,
        input: {
          // org_repo (F4.6) solo existe para vacantes API: usa su arnés de tests.
          template: source.kind === 'builtin' ? source.key : ('API' as const),
          attempt: row.attempt,
          lastFeedback: row.lastFeedback,
          job: row.job,
        } satisfies GenerationInput,
        source,
      };
    });
    if (input === null) return;
    // El gasto de la generación se atribuye a la vacante sin consultas extra (ya estaba cargada).
    job = { ...job, jobId: input.jobId };
    if (input.source.kind === 'org_repo') {
      await this.processOrgRepo(job, input.input, input.source);
      return;
    }
    return this.processBuiltin(job, input.input);
  }

  private async processBuiltin(job: AttributedJob, input: GenerationInput): Promise<void> {
    const { template } = input;
    if (template === 'QA') return this.processQa(job, { ...input, template });
    if (template === 'PRODUCT') return this.processProduct(job, { ...input, template });
    if (template === 'HR') return this.processHr(job, { ...input, template });
    if (template === 'ACCOUNTING' || template === 'AUDIT') {
      return this.processCase(job, { ...input, template });
    }
    if (!isCodeTemplate(template)) throw new Error('Unsupported challenge template');
    await this.processCode(job, { ...input, template });
  }

  /** API y FULLSTACK (F4): tests ocultos + solución, validados contra referencia y plantilla. */
  private async processCode(
    job: AttributedJob,
    input: GenerationInput<CodeTemplateKey>,
  ): Promise<void> {
    const produced = this.useSamples
      ? await this.fromSample(input.template)
      : await this.fromAi(job, input);
    if (produced === null) return;
    const { generated, promptRef: usedPromptRef, model, provider } = produced;
    const errors = validateGeneratedChallenge(generated, input.template);
    if (errors.length > 0) {
      await this.retryOrFail(job, 'semantic_validation_failed', semanticFeedback(errors));
      return;
    }

    const hiddenKey = this.env.HIDDEN_TESTS_KEY;
    if (hiddenKey === undefined) throw new Error('HIDDEN_TESTS_KEY is not configured');
    const keys = challengeArtifactKeys(job.organizationId, job.challengeId, job.generation);
    // Primero R2 (llaves nuevas por generación, nada se pisa) y luego la base.
    await this.storage.put({
      key: keys.tests,
      body: Buffer.from(encryptHiddenTests(generated.hiddenTests, hiddenKey, job.challengeId)),
      contentType: 'text/plain',
    });
    await this.storage.put({
      key: keys.reference,
      body: encodeBundle(generated.referenceSolution),
      contentType: 'application/gzip',
    });
    await this.storage.put({
      key: keys.template,
      body: encodeBundle([]),
      contentType: 'application/gzip',
    });

    const plan = await this.db.asOrg(
      job.organizationId,
      async (tx): Promise<DispatchPlan | null> => {
        await lockChallenge(tx, job.challengeId);
        const current = await tx.challenge.findUnique({
          where: { id: job.challengeId },
          select: { status: true, generation: true },
        });
        if (current?.generation !== job.generation || current.status !== 'GENERATING') return null;
        const names = hiddenTestNames(generated.hiddenTests);
        await tx.challenge.update({
          where: { id: job.challengeId },
          data: {
            status: 'VALIDATING',
            title: generated.title,
            businessContext: generated.businessContext,
            stories: generated.stories,
            contract: generated.contract,
            hiddenTestNames: names.map((n) => ({ ...n })),
            testsKey: keys.tests,
            referenceKey: keys.reference,
            templateKey: keys.template,
            promptVersion: usedPromptRef,
            model: `${provider}:${model}`,
            failureReason: null,
          },
        });
        const runs = [];
        for (const [purpose, bundleKey] of [
          ['VALIDATE_REFERENCE', keys.reference],
          ['VALIDATE_TEMPLATE', keys.template],
        ] as const) {
          const run = await tx.challengeRun.create({
            data: {
              organizationId: job.organizationId,
              challengeId: job.challengeId,
              purpose,
              generation: job.generation,
            },
            select: { id: true },
          });
          runs.push({ id: run.id, purpose, bundleKey });
        }
        await audit(tx, {
          organizationId: job.organizationId,
          actorId: null,
          action: 'challenge.generated',
          targetType: 'Challenge',
          targetId: job.challengeId,
          after: {
            generation: job.generation,
            attempt: input.attempt,
            tests: names.length,
            promptRef: usedPromptRef,
            model,
          },
        });
        return { runs, testsKey: keys.tests };
      },
    );
    if (plan === null) return;
    await this.dispatchRuns(job, input.template, plan);
  }

  /**
   * F4.6 · Reto sobre el repo propio de la empresa (solo HTTP API). Snapshot del commit fijado con
   * el token de su instalación, contexto acotado para la IA (o la muestra en modo fixture), reglas
   * semánticas y de rutas, y la misma validación que builtin: el runner descarga el snapshot él
   * mismo y la referencia debe pasar todo y el snapshot tal cual fallar cada test de HU.
   */
  private async processOrgRepo(
    job: AttributedJob,
    input: GenerationInput,
    source: OrgRepoTemplateSource,
  ): Promise<void> {
    const connection = await this.db.asOrg(job.organizationId, (tx) =>
      this.connections.activeById(tx, source.connectionId),
    );
    if (connection === null) {
      await this.failGeneration(job, 'org_repo_unavailable');
      return;
    }
    let snapshot: SnapshotEntry[];
    try {
      snapshot = await this.snapshots.load({
        installationId: Number(connection.installationId),
        owner: connection.accountLogin,
        repoFullName: source.repoFullName,
        commitSha: source.commitSha,
      });
    } catch (error) {
      if (error instanceof SnapshotError) {
        await this.failGeneration(job, `snapshot_${error.code}`);
        return;
      }
      if (error instanceof GitHubError && !error.retryable) {
        await this.failGeneration(job, 'org_repo_unavailable');
        return;
      }
      throw error;
    }

    // Reto propio nivel 1: HUs de la empresa (en línea o del markdown del snapshot), tal cual.
    const own = resolveOwnStories(source.config, storiesFileFromSnapshot(source.config, snapshot));
    if (own?.ok === false) {
      await this.failGeneration(job, 'own_stories_invalid', storiesFailureDetail(own.issue));
      return;
    }

    // Reto propio nivel 2: tests ocultos de la empresa, sin IA.
    if (own?.ok && source.config.hidden_tests !== undefined) {
      await this.processOwnTests(job, input, source, {
        installationId: Number(connection.installationId),
        snapshot,
        stories: own.stories,
      });
      return;
    }

    let produced: Produced<GeneratedOrgRepoChallenge> | null;
    if (own?.ok) {
      produced = await this.ownStoryTests(job, input, source, snapshot, own.stories);
    } else if (this.useSamples) {
      produced = {
        generated: await loadSampleOrgRepoChallenge(),
        promptRef: `fixture:${ORG_REPO_SAMPLE}`,
        provider: 'fixture',
        model: ORG_REPO_SAMPLE,
      };
    } else {
      const context = buildRepoContext(snapshot);
      produced = await this.runAi(
        job,
        this.requests.orgRepoChallengeGen({
          language: input.job.language,
          durationMinutes: input.job.challengeMinutes,
          aiAllowed: input.job.aiAllowed,
          job: this.jobBrief(input),
          repo: {
            fullName: source.repoFullName,
            runtime: source.runtime,
            config: source.config,
            tree: context.tree,
            files: context.files,
          },
          previousFailure: input.lastFeedback,
        }),
        generatedOrgRepoChallengeSchema,
      );
    }
    if (produced === null) return;
    const { generated, promptRef: usedPromptRef, model, provider } = produced;
    const errors = [
      ...ownStoryTestsErrors(generated),
      ...validateOrgRepoChallenge(generated),
      ...validateReferenceWrites(
        generated.referenceSolution,
        snapshot.map((e) => e.path),
      ),
    ];
    if (errors.length > 0) {
      await this.retryOrFail(job, 'semantic_validation_failed', semanticFeedback(errors));
      return;
    }

    const hiddenKey = this.env.HIDDEN_TESTS_KEY;
    if (hiddenKey === undefined) throw new Error('HIDDEN_TESTS_KEY is not configured');
    const keys = challengeArtifactKeys(job.organizationId, job.challengeId, job.generation);
    // Primero R2 (llaves nuevas por generación, nada se pisa) y luego la base. La referencia y los
    // tests se guardan cifrados/empaquetados como en builtin; el código de la empresa no se copia.
    await this.storage.put({
      key: keys.tests,
      body: Buffer.from(encryptHiddenTests(generated.hiddenTests, hiddenKey, job.challengeId)),
      contentType: 'text/plain',
    });
    await this.storage.put({
      key: keys.reference,
      body: encodeBundle(generated.referenceSolution),
      contentType: 'application/gzip',
    });
    await this.storage.put({
      key: keys.template,
      body: encodeBundle([]),
      contentType: 'application/gzip',
    });
    const orgRepo: RunnerOrgRepo = {
      runtime: source.runtime,
      config: source.config,
      source: {
        installationId: Number(connection.installationId),
        repoFullName: source.repoFullName,
        commitSha: source.commitSha,
      },
    };

    const plan = await this.db.asOrg(
      job.organizationId,
      async (tx): Promise<DispatchPlan | null> => {
        await lockChallenge(tx, job.challengeId);
        const current = await tx.challenge.findUnique({
          where: { id: job.challengeId },
          select: { status: true, generation: true },
        });
        if (current?.generation !== job.generation || current.status !== 'GENERATING') return null;
        const names = hiddenTestNames(generated.hiddenTests);
        await tx.challenge.update({
          where: { id: job.challengeId },
          data: {
            status: 'VALIDATING',
            title: generated.title,
            businessContext: generated.businessContext,
            stories: generated.stories,
            contract: generated.contract,
            hiddenTestNames: names.map((n) => ({ ...n })),
            testsKey: keys.tests,
            referenceKey: keys.reference,
            templateKey: keys.template,
            promptVersion: usedPromptRef,
            model: `${provider}:${model}`,
            failureReason: null,
          },
        });
        const runs = [];
        for (const [purpose, bundleKey] of [
          ['VALIDATE_REFERENCE', keys.reference],
          ['VALIDATE_TEMPLATE', keys.template],
        ] as const) {
          const run = await tx.challengeRun.create({
            data: {
              organizationId: job.organizationId,
              challengeId: job.challengeId,
              purpose,
              generation: job.generation,
            },
            select: { id: true },
          });
          runs.push({ id: run.id, purpose, bundleKey });
        }
        await audit(tx, {
          organizationId: job.organizationId,
          actorId: null,
          action: 'challenge.generated',
          targetType: 'Challenge',
          targetId: job.challengeId,
          after: {
            generation: job.generation,
            attempt: input.attempt,
            tests: names.length,
            promptRef: usedPromptRef,
            model,
            source: 'org_repo',
            level: own === null ? 'ai' : 'own_stories',
            commitSha: source.commitSha,
            snapshotFiles: snapshot.length,
          },
        });
        return { runs, testsKey: keys.tests, orgRepo };
      },
    );
    if (plan === null) return;
    await this.dispatchRuns(job, 'API', plan);
  }

  /**
   * Reto propio nivel 2: HUs y tests ocultos de la empresa. No hay IA ni artefactos generados: los
   * tests viven en `hidden_tests` del commit fijado y el runner los restaura en el sandbox (de
   * nuevo desde ese commit al calificar). La única corrida (VALIDATE_TEMPLATE con un paquete vacío)
   * comprueba que `test` corre, deja un reporte JUnit legible y etiqueta cada HU y criterio; al
   * volver, ChallengeService guarda los nombres etiquetados como tests esperados.
   */
  private async processOwnTests(
    job: AttributedJob,
    input: GenerationInput,
    source: OrgRepoTemplateSource,
    ctx: { installationId: number; snapshot: readonly SnapshotEntry[]; stories: UserStory[] },
  ): Promise<void> {
    const dir = source.config.hidden_tests ?? '';
    if (hiddenTestFileCount(ctx.snapshot, source.config) === 0) {
      await this.failGeneration(job, 'own_tests_invalid', [
        {
          storyKey: null,
          message: `The hidden_tests directory "${dir}" has no files at the pinned commit.`,
        },
      ]);
      return;
    }
    const hiddenKey = this.env.HIDDEN_TESTS_KEY;
    if (hiddenKey === undefined) throw new Error('HIDDEN_TESTS_KEY is not configured');
    const keys = challengeArtifactKeys(job.organizationId, job.challengeId, job.generation);
    // Artefactos vacíos con la misma forma que los demás retos (la calificación exige testsKey):
    // los tests reales nunca salen del repo de la empresa ni se copian a R2.
    await this.storage.put({
      key: keys.tests,
      body: Buffer.from(encryptHiddenTests([], hiddenKey, job.challengeId)),
      contentType: 'text/plain',
    });
    await this.storage.put({
      key: keys.template,
      body: encodeBundle([]),
      contentType: 'application/gzip',
    });
    const orgRepo: RunnerOrgRepo = {
      runtime: source.runtime,
      config: source.config,
      source: {
        installationId: ctx.installationId,
        repoFullName: source.repoFullName,
        commitSha: source.commitSha,
      },
    };
    const plan = await this.db.asOrg(
      job.organizationId,
      async (tx): Promise<DispatchPlan | null> => {
        await lockChallenge(tx, job.challengeId);
        const current = await tx.challenge.findUnique({
          where: { id: job.challengeId },
          select: { status: true, generation: true },
        });
        if (current?.generation !== job.generation || current.status !== 'GENERATING') return null;
        await tx.challenge.update({
          where: { id: job.challengeId },
          data: {
            status: 'VALIDATING',
            title: input.job.title,
            businessContext: null,
            stories: ctx.stories,
            contract: [],
            hiddenTestNames: [],
            testsKey: keys.tests,
            referenceKey: null,
            templateKey: keys.template,
            promptVersion: OWN_TESTS_PROMPT_REF,
            model: null,
            failureReason: null,
          },
        });
        const run = await tx.challengeRun.create({
          data: {
            organizationId: job.organizationId,
            challengeId: job.challengeId,
            purpose: 'VALIDATE_TEMPLATE',
            generation: job.generation,
          },
          select: { id: true },
        });
        await audit(tx, {
          organizationId: job.organizationId,
          actorId: null,
          action: 'challenge.generated',
          targetType: 'Challenge',
          targetId: job.challengeId,
          after: {
            generation: job.generation,
            attempt: input.attempt,
            promptRef: OWN_TESTS_PROMPT_REF,
            source: 'org_repo',
            level: 'own_tests',
            commitSha: source.commitSha,
            snapshotFiles: ctx.snapshot.length,
            hiddenTestFiles: hiddenTestFileCount(ctx.snapshot, source.config),
          },
        });
        return {
          runs: [{ id: run.id, purpose: 'VALIDATE_TEMPLATE', bundleKey: keys.template }],
          testsKey: keys.tests,
          orgRepo,
        };
      },
    );
    if (plan === null) return;
    await this.dispatchRuns(job, 'API', plan);
  }

  /**
   * Reto propio nivel 1: la IA escribe SOLO tests, contrato y referencia para las HUs de la
   * empresa (o la muestra en modo fixture, con esas mismas HUs). Las HUs nunca salen de la IA: se
   * usan las de la empresa tal cual. Si la IA dice que una HU no se puede probar, falla de forma
   * controlada con el motivo por HU (sin reintentos: la empresa debe aclarar la historia).
   */
  private async ownStoryTests(
    job: AttributedJob,
    input: GenerationInput,
    source: OrgRepoTemplateSource,
    snapshot: readonly SnapshotEntry[],
    stories: UserStory[],
  ): Promise<Produced<GeneratedOrgRepoChallenge> | null> {
    if (this.useSamples) {
      const sample = await loadSampleOrgRepoChallenge();
      return {
        generated: { ...sample, stories },
        promptRef: `fixture:${ORG_REPO_SAMPLE}`,
        provider: 'fixture',
        model: ORG_REPO_SAMPLE,
      };
    }
    const context = buildRepoContext(snapshot);
    const produced = await this.runAi(
      job,
      this.requests.orgRepoStoryTestsGen({
        language: input.job.language,
        durationMinutes: input.job.challengeMinutes,
        aiAllowed: input.job.aiAllowed,
        job: this.jobBrief(input),
        stories,
        repo: {
          fullName: source.repoFullName,
          runtime: source.runtime,
          config: source.config,
          tree: context.tree,
          files: context.files,
        },
        previousFailure: input.lastFeedback,
      }),
      generatedOwnStoryTestsSchema,
    );
    if (produced === null) return null;
    const out = produced.generated;
    if (out.verdict === 'untestable') {
      const keys = new Set(stories.map((s) => s.key));
      const detail = out.untestable
        .filter((u) => keys.has(u.storyKey))
        .map((u) => ({ storyKey: u.storyKey, message: u.reason }));
      if (detail.length === 0) {
        await this.retryOrFail(
          job,
          'semantic_validation_failed',
          semanticFeedback([
            'verdict "untestable" needs at least one existing story in untestable',
          ]),
        );
        return null;
      }
      await this.failGeneration(job, 'stories_untestable', detail);
      return null;
    }
    return {
      ...produced,
      generated: {
        title: out.title,
        businessContext: out.businessContext,
        stories,
        contract: out.contract,
        hiddenTests: out.hiddenTests,
        referenceSolution: out.referenceSolution,
      },
    };
  }

  /**
   * Fallo sin reintento con un motivo controlado (la conexión o el snapshot no sirven, o las HUs
   * propias no se pueden usar). `detail` (reto propio) queda para la empresa en failureDetail.
   */
  private async failGeneration(
    job: AttributedJob,
    reason: string,
    detail?: readonly ChallengeFailureDetail[],
  ): Promise<void> {
    await this.db.asOrg(job.organizationId, async (tx) => {
      await lockChallenge(tx, job.challengeId);
      const updated = await tx.challenge.updateMany({
        where: { id: job.challengeId, generation: job.generation, status: 'GENERATING' },
        data: {
          status: 'FAILED',
          failureReason: reason,
          ...(detail === undefined ? {} : { lastFeedback: encodeFailureDetail(detail) }),
        },
      });
      if (updated.count === 0) return;
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'challenge.failed',
        targetType: 'Challenge',
        targetId: job.challengeId,
        after: { reason },
      });
    });
  }

  /** ¿Retos de muestra en vez de IA? Solo fuera de producción (el env ya lo exige). */
  private get useSamples(): boolean {
    return this.env.CHALLENGE_GEN_SOURCE === 'fixture' && this.env.NODE_ENV !== 'production';
  }

  /**
   * QA (F4.5): app de referencia + fallas + tests de referencia. Se guardan en R2 los tests y las
   * fallas cifrados, la referencia y la app con TODAS las fallas (la del candidato), y se pide UNA
   * corrida VALIDATE_QA con cada falla sola y todas juntas como variantes.
   */
  private async processQa(job: AttributedJob, input: GenerationInput<'QA'>): Promise<void> {
    const produced: Produced<GeneratedQaChallenge> | null = this.useSamples
      ? {
          generated: await loadSampleQaChallenge(),
          promptRef: `fixture:${sampleName('QA')}`,
          provider: 'fixture',
          model: sampleName('QA'),
        }
      : await this.runAi(
          job,
          this.requests.qaChallengeGen({
            language: input.job.language,
            durationMinutes: input.job.challengeMinutes,
            aiAllowed: input.job.aiAllowed,
            job: this.jobBrief(input),
            previousFailure: input.lastFeedback,
          }),
          generatedQaChallengeSchema,
        );
    if (produced === null) return;
    const { generated, promptRef: usedPromptRef, model, provider } = produced;
    const errors = validateGeneratedQaChallenge(generated);
    if (errors.length > 0) {
      await this.retryOrFail(job, 'semantic_validation_failed', semanticFeedback(errors));
      return;
    }

    const hiddenKey = this.env.HIDDEN_TESTS_KEY;
    if (hiddenKey === undefined) throw new Error('HIDDEN_TESTS_KEY is not configured');
    const keys = challengeArtifactKeys(job.organizationId, job.challengeId, job.generation);
    // Primero R2 (llaves nuevas por generación, nada se pisa) y luego la base.
    await this.storage.put({
      key: keys.tests,
      body: Buffer.from(encryptHiddenTests(generated.referenceTests, hiddenKey, job.challengeId)),
      contentType: 'text/plain',
    });
    await this.storage.put({
      key: keys.bugs,
      body: Buffer.from(encryptHiddenTests(bugFiles(generated.bugs), hiddenKey, job.challengeId)),
      contentType: 'text/plain',
    });
    await this.storage.put({
      key: keys.reference,
      body: encodeBundle(generated.referenceApp),
      contentType: 'application/gzip',
    });
    await this.storage.put({
      key: keys.template,
      body: encodeBundle(applyBugs(generated.referenceApp, generated.bugs)),
      contentType: 'application/gzip',
    });

    const plan = await this.db.asOrg(
      job.organizationId,
      async (tx): Promise<DispatchPlan | null> => {
        await lockChallenge(tx, job.challengeId);
        const current = await tx.challenge.findUnique({
          where: { id: job.challengeId },
          select: { status: true, generation: true },
        });
        if (current?.generation !== job.generation || current.status !== 'GENERATING') return null;
        const names = hiddenTestNames(generated.referenceTests);
        await tx.challenge.update({
          where: { id: job.challengeId },
          data: {
            status: 'VALIDATING',
            title: generated.title,
            businessContext: generated.businessContext,
            stories: generated.stories,
            contract: generated.contract,
            hiddenTestNames: names.map((n) => ({ ...n })),
            qaBugs: qaBugViews(generated.bugs),
            testsKey: keys.tests,
            referenceKey: keys.reference,
            templateKey: keys.template,
            bugsKey: keys.bugs,
            promptVersion: usedPromptRef,
            model: `${provider}:${model}`,
            failureReason: null,
          },
        });
        const run = await tx.challengeRun.create({
          data: {
            organizationId: job.organizationId,
            challengeId: job.challengeId,
            purpose: 'VALIDATE_QA',
            generation: job.generation,
          },
          select: { id: true },
        });
        await audit(tx, {
          organizationId: job.organizationId,
          actorId: null,
          action: 'challenge.generated',
          targetType: 'Challenge',
          targetId: job.challengeId,
          after: {
            generation: job.generation,
            attempt: input.attempt,
            tests: names.length,
            bugs: generated.bugs.length,
            promptRef: usedPromptRef,
            model,
          },
        });
        return {
          runs: [
            {
              id: run.id,
              purpose: 'VALIDATE_QA',
              bundleKey: keys.reference,
              variants: qaVariants(generated.bugs),
            },
          ],
          testsKey: keys.tests,
        };
      },
    );
    if (plan === null) return;
    await this.dispatchRuns(job, 'QA', plan);
  }

  /**
   * PRODUCT (F4.5): caso de negocio validado solo con reglas semánticas (sin runner). El caso se
   * guarda en la base y el reto pasa directo a READY_FOR_REVIEW.
   */
  private async processProduct(
    job: AttributedJob,
    input: GenerationInput<'PRODUCT'>,
  ): Promise<void> {
    const produced: Produced<GeneratedProductCase> | null = this.useSamples
      ? {
          generated: await loadSampleProductCase(),
          promptRef: `fixture:${sampleName('PRODUCT')}`,
          provider: 'fixture',
          model: sampleName('PRODUCT'),
        }
      : await this.runAi(
          job,
          this.requests.productCaseGen({
            language: input.job.language,
            durationMinutes: input.job.challengeMinutes,
            job: this.jobBrief(input),
            previousFailure: input.lastFeedback,
          }),
          generatedProductCaseSchema,
        );
    if (produced === null) return;
    const { generated, promptRef: usedPromptRef, model, provider } = produced;
    // La muestra es fija (en español): su idioma no se compara con el de la vacante.
    const errors = validateGeneratedProductCase(
      generated,
      this.useSamples ? null : input.job.language,
    );
    if (errors.length > 0) {
      await this.retryOrFail(job, 'semantic_validation_failed', semanticFeedback(errors));
      return;
    }
    await this.db.asOrg(job.organizationId, async (tx) => {
      await lockChallenge(tx, job.challengeId);
      const current = await tx.challenge.findUnique({
        where: { id: job.challengeId },
        select: { status: true, generation: true },
      });
      if (current?.generation !== job.generation || current.status !== 'GENERATING') return;
      await tx.challenge.update({
        where: { id: job.challengeId },
        data: {
          status: 'READY_FOR_REVIEW',
          title: generated.title,
          businessContext: generated.businessContext,
          productCase: generated,
          promptVersion: usedPromptRef,
          model: `${provider}:${model}`,
          failureReason: null,
          lastFeedback: null,
        },
      });
      const after = {
        generation: job.generation,
        attempt: input.attempt,
        promptRef: usedPromptRef,
        model,
      };
      for (const action of ['challenge.generated', 'challenge.validated']) {
        await audit(tx, {
          organizationId: job.organizationId,
          actorId: null,
          action,
          targetType: 'Challenge',
          targetId: job.challengeId,
          after,
        });
      }
    });
  }

  /** Entrada común de los generadores de F4.5b (la descripción es dato no confiable). */
  private roleCaseInput(input: GenerationInput): RoleCaseGenInput {
    return {
      language: input.job.language,
      durationMinutes: input.job.challengeMinutes,
      job: this.jobBrief(input),
      previousFailure: input.lastFeedback,
    };
  }

  /** Muestra fija de F4.5b con su origen (`fixture:<nombre>`), sin cuota ni tokens. */
  private async fixture<T>(
    template: ChallengeTemplateKey,
    load: () => Promise<T>,
  ): Promise<Produced<T>> {
    return {
      generated: await load(),
      promptRef: `fixture:${sampleName(template)}`,
      provider: 'fixture',
      model: sampleName(template),
    };
  }

  /**
   * HR (F4.5b): como PRODUCT. Caso validado solo con reglas semánticas (sin runner); se guarda en
   * la base (roleCase) y el reto pasa directo a READY_FOR_REVIEW.
   */
  private async processHr(job: AttributedJob, input: GenerationInput<'HR'>): Promise<void> {
    const produced = this.useSamples
      ? await this.fixture('HR', loadSampleHrCase)
      : await this.runAi(
          job,
          this.requests.hrCaseGen(this.roleCaseInput(input)),
          generatedHrCaseSchema,
        );
    if (produced === null) return;
    const errors = validateGeneratedHrCase(
      produced.generated,
      this.useSamples ? null : input.job.language,
    );
    if (errors.length > 0) {
      await this.retryOrFail(job, 'semantic_validation_failed', semanticFeedback(errors));
      return;
    }
    await this.markReady(job, input, produced, {
      title: produced.generated.title,
      businessContext: produced.generated.businessContext,
      roleCase: produced.generated,
    });
  }

  /**
   * ACCOUNTING y AUDIT (F4.5b, tipo CASE): la IA da solo el escenario; el dataset, la clave y el
   * Excel salen de código (deterministas por semilla). Validación en código, sin runner: escenario
   * coherente, cada error sembrado detectable una sola vez, totales que cuadran y clave igual a los
   * datos. El Excel va a R2 y la clave se guarda cifrada (AAD = id del reto).
   */
  private async processCase(
    job: AttributedJob,
    input: GenerationInput<'ACCOUNTING' | 'AUDIT'>,
  ): Promise<void> {
    const language = input.job.language;
    // La muestra es fija (en español): su idioma no se compara con el de la vacante.
    const checkLanguage = this.useSamples ? null : language;
    const seed = this.useSamples ? FIXTURE_CASE_SEED : randomInt(0, 2 ** 31 - 1);
    let built: BuiltCase;
    if (input.template === 'ACCOUNTING') {
      const produced = this.useSamples
        ? await this.fixture('ACCOUNTING', loadSampleAccountingCase)
        : await this.runAi(
            job,
            this.requests.accountingCaseGen(this.roleCaseInput(input)),
            generatedAccountingCaseSchema,
          );
      if (produced === null) return;
      const scenario = produced.generated;
      const errors = validateAccountingScenario(scenario, checkLanguage);
      if (errors.length > 0) {
        await this.retryOrFail(job, 'semantic_validation_failed', semanticFeedback(errors));
        return;
      }
      const dataset = generateAccountingDataset(scenario, seed, language);
      const problems = checkAccountingDataset(scenario, dataset);
      if (problems.length > 0) {
        await this.retryOrFail(job, 'case_validation_failed', semanticFeedback(problems));
        return;
      }
      built = {
        produced,
        roleCase: scenario,
        key: dataset.key,
        workbook: await buildAccountingWorkbook(scenario, dataset, language),
        stats: {
          lines: dataset.bank.length + dataset.book.length,
          seeded: scenario.seededErrors.length,
        },
      };
    } else {
      const produced = this.useSamples
        ? await this.fixture('AUDIT', loadSampleAuditCase)
        : await this.runAi(
            job,
            this.requests.auditCaseGen(this.roleCaseInput(input)),
            generatedAuditCaseSchema,
          );
      if (produced === null) return;
      const scenario = produced.generated;
      const errors = validateAuditScenario(scenario, checkLanguage);
      if (errors.length > 0) {
        await this.retryOrFail(job, 'semantic_validation_failed', semanticFeedback(errors));
        return;
      }
      const dataset = generateAuditDataset(scenario, seed);
      const problems = checkAuditDataset(scenario, dataset);
      if (problems.length > 0) {
        await this.retryOrFail(job, 'case_validation_failed', semanticFeedback(problems));
        return;
      }
      built = {
        produced,
        roleCase: scenario,
        key: dataset.key,
        workbook: await buildAuditWorkbook(scenario, dataset, language),
        stats: { lines: dataset.transactions.length, seeded: scenario.seededDeviations.length },
      };
    }

    const hiddenKey = this.env.HIDDEN_TESTS_KEY;
    if (hiddenKey === undefined) throw new Error('HIDDEN_TESTS_KEY is not configured');
    const keys = challengeArtifactKeys(job.organizationId, job.challengeId, job.generation);
    // Primero R2 (llave nueva por generación, nada se pisa) y luego la base.
    await this.storage.put({
      key: keys.workbook,
      body: built.workbook,
      contentType: XLSX_CONTENT_TYPE,
      contentDisposition: 'attachment; filename="case.xlsx"',
    });
    await this.markReady(
      job,
      input,
      built.produced,
      {
        title: built.produced.generated.title,
        businessContext: built.produced.generated.businessContext,
        roleCase: built.roleCase,
        caseSeed: seed,
        workbookKey: keys.workbook,
        caseKeyCipher: encryptCaseKey(built.key, hiddenKey, job.challengeId),
      },
      built.stats,
    );
  }

  /** Guarda el contenido validado y pasa a READY_FOR_REVIEW (solo si sigue siendo esta generación). */
  private async markReady(
    job: AttributedJob,
    input: GenerationInput,
    produced: Produced<unknown>,
    data: Prisma.ChallengeUpdateInput,
    stats: Record<string, number> = {},
  ): Promise<void> {
    await this.db.asOrg(job.organizationId, async (tx) => {
      await lockChallenge(tx, job.challengeId);
      const current = await tx.challenge.findUnique({
        where: { id: job.challengeId },
        select: { status: true, generation: true },
      });
      if (current?.generation !== job.generation || current.status !== 'GENERATING') return;
      await tx.challenge.update({
        where: { id: job.challengeId },
        data: {
          ...data,
          status: 'READY_FOR_REVIEW',
          promptVersion: produced.promptRef,
          model: `${produced.provider}:${produced.model}`,
          failureReason: null,
          lastFeedback: null,
        },
      });
      const after = {
        generation: job.generation,
        attempt: input.attempt,
        promptRef: produced.promptRef,
        model: produced.model,
        ...stats,
      };
      for (const action of ['challenge.generated', 'challenge.validated']) {
        await audit(tx, {
          organizationId: job.organizationId,
          actorId: null,
          action,
          targetType: 'Challenge',
          targetId: job.challengeId,
          after,
        });
      }
    });
  }

  /** Datos de la vacante que recibe el prompt (la descripción se trata como dato no confiable). */
  private jobBrief(input: GenerationInput): GenerationInput['job'] {
    return input.job;
  }

  /**
   * Llama a la IA y revalida con el esquema. null = intento fallido (salida inválida) ya
   * reencolado o marcado FAILED.
   */
  private async runAi<T>(
    job: AttributedJob,
    request: StructuredRequest<T>,
    schema: z.ZodType<T>,
  ): Promise<Produced<T> | null> {
    await this.quota.assertAvailable(job.organizationId);
    let result;
    try {
      result = await this.ai.runDetailed(request, {
        organizationId: job.organizationId,
        ...(job.jobId === undefined ? {} : { jobId: job.jobId }),
      });
    } catch (error) {
      // Salida inválida tras los reintentos del servicio: cuenta como un intento fallido más.
      if (error instanceof AiError && error.code === 'invalid_output') {
        await this.retryOrFail(
          job,
          'invalid_output',
          'The previous answer did not match the JSON schema. Follow it exactly.',
        );
        return null;
      }
      throw error;
    }
    // AiService ya validó; se revalida porque aquí se decide qué se guarda.
    const parsed = schema.safeParse(result.data);
    if (!parsed.success) {
      await this.retryOrFail(job, 'invalid_output', 'The answer did not match the JSON schema.');
      return null;
    }
    return {
      generated: parsed.data,
      promptRef: request.promptRef,
      provider: result.provider,
      model: result.model,
    };
  }

  /** Muestra validada del runner para la plantilla: determinista, sin cuota ni tokens. */
  private async fromSample(template: CodeTemplateKey): Promise<Produced> {
    return {
      generated: await loadSampleChallenge(template),
      promptRef: `fixture:${sampleName(template)}`,
      provider: 'fixture',
      model: sampleName(template),
    };
  }

  /** Reto de código generado por la IA. null = intento fallido ya reencolado o marcado FAILED. */
  private fromAi(
    job: AttributedJob,
    input: GenerationInput<CodeTemplateKey>,
  ): Promise<Produced | null> {
    return this.runAi(
      job,
      this.requests.challengeGen({
        language: input.job.language,
        template: input.template,
        durationMinutes: input.job.challengeMinutes,
        aiAllowed: input.job.aiAllowed,
        job: this.jobBrief(input),
        previousFailure: input.lastFeedback,
      }),
      generatedChallengeSchema,
    );
  }

  /** Pide las corridas de validación. Si el runner no responde, el reto queda FAILED. */
  private async dispatchRuns(
    job: AttributedJob,
    template: ChallengeTemplateKey,
    plan: DispatchPlan,
  ): Promise<void> {
    try {
      const hiddenTestsUrl = await this.storage.signedGetUrl(plan.testsKey, RUNNER_URL_TTL_SECONDS);
      for (const run of plan.runs) {
        const request: RunnerRequest = {
          runId: run.id,
          challengeId: job.challengeId,
          purpose: run.purpose,
          template,
          workspace: {
            kind: 'bundle',
            url: await this.storage.signedGetUrl(run.bundleKey, RUNNER_URL_TTL_SECONDS),
          },
          hiddenTestsUrl,
          callbackUrl: `${this.callbackBase()}/internal/v1/runner/runs/${run.id}/result`,
          ...(run.variants === undefined ? {} : { variants: run.variants }),
          ...(plan.orgRepo === undefined ? {} : { orgRepo: plan.orgRepo }),
        };
        await this.runner.dispatch(request);
      }
    } catch (error) {
      this.logger.error(
        `Could not dispatch validation runs (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
      await this.db.asOrg(job.organizationId, async (tx) => {
        await lockChallenge(tx, job.challengeId);
        const updated = await tx.challenge.updateMany({
          where: { id: job.challengeId, generation: job.generation, status: 'VALIDATING' },
          data: { status: 'FAILED', failureReason: 'runner_unavailable' },
        });
        if (updated.count === 1) {
          await audit(tx, {
            organizationId: job.organizationId,
            actorId: null,
            action: 'challenge.failed',
            targetType: 'Challenge',
            targetId: job.challengeId,
            after: { reason: 'runner_unavailable' },
          });
        }
      });
    }
  }

  /** URL a la que el runner devuelve el resultado (la API pública, o localhost en desarrollo). */
  private callbackBase(): string {
    return this.env.API_PUBLIC_URL ?? `http://localhost:${String(this.env.API_PORT)}`;
  }

  /** Fallo de un intento de esta generación: regenera con el diagnóstico o queda FAILED. */
  async retryOrFail(job: GenerateChallengeJob, reason: string, feedback: string): Promise<void> {
    const next = await this.db.asOrg(job.organizationId, async (tx) => {
      await lockChallenge(tx, job.challengeId);
      const challenge = await tx.challenge.findUnique({
        where: { id: job.challengeId },
        select: { id: true, organizationId: true, status: true, attempt: true, generation: true },
      });
      if (challenge?.generation !== job.generation || challenge.status !== 'GENERATING') {
        return null;
      }
      return nextAttemptOrFail(tx, challenge, reason, feedback);
    });
    if (next !== null) await this.enqueue(job.organizationId, job.challengeId, next);
  }

  /** Sin más reintentos (cuota, tope, proveedor caído): FAILED con el código controlado. */
  private async markFailed(job: AttributedJob, error: unknown): Promise<void> {
    const reason = error instanceof AiError ? error.code : 'internal_error';
    await this.db.asOrg(job.organizationId, async (tx) => {
      await lockChallenge(tx, job.challengeId);
      const updated = await tx.challenge.updateMany({
        where: { id: job.challengeId, generation: job.generation, status: 'GENERATING' },
        data: { status: 'FAILED', failureReason: reason },
      });
      if (updated.count === 0) return;
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'challenge.failed',
        targetType: 'Challenge',
        targetId: job.challengeId,
        after: { reason },
      });
    });
  }
}
