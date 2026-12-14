import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  contractEndpointSchema,
  generatedAccountingCaseSchema,
  generatedAuditCaseSchema,
  generatedHrCaseSchema,
  generatedProductCaseSchema,
  SIGNED_URL_TTL_SECONDS,
  isTemplateAllowed,
  ownChallengeLevel,
  SUPPORTED_JOB_CATEGORIES,
  userStorySchema,
  challengeTemplateSourceSchema,
  type ApiEnv,
  type ChallengeDetailWithRoles,
  type ChallengeGenerateRequest,
  type ChallengeSourceView,
  type ChallengeTemplateKey,
  type ChallengeTemplateSource,
  type ChallengeType,
  RUNNER_MAX_SECONDS,
  type RunnerResult,
  type SignedUrl,
} from '@hiremind/shared';
import { z } from 'zod';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { AiQuotaService } from '../ai/ai.providers.js';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import {
  ApiError,
  badRequest,
  challengeNotApplicable,
  conflict,
  notFound,
} from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { startOfUtcDay } from '../behavioral/round-state.js';
import {
  ChallengeGenerationProcessor,
  lockChallenge,
  nextAttemptOrFail,
} from './challenge-gen.processor.js';
import { evaluateRun, runFeedback, type RunEvaluation } from './challenge-runs.js';
import { decodeFailureDetail, encodeFailureDetail } from './org-repo/own-stories.js';
import {
  evaluateOwnTestsRun,
  isOwnTestsSource,
  type OwnTestsEvaluation,
} from './org-repo/own-tests.js';
import type { HiddenTestName } from './challenge-validation.js';
import { evaluateQaRun, qaBugViewsSchema } from './qa-challenge.js';
import { GradingService } from '../grading/grading.service.js';
import { TestRunner } from './runner/test-runner.js';
import { StorageService } from '../storage/storage.service.js';
import { decryptCaseKey } from './case/case-key.js';
import { JobRepoService, jobRepoView, jobRepoViewSelect } from './job-repo/job-repo.service.js';
import { GithubConnectionService } from './org-repo/github-connection.service.js';

const hiddenTestNamesSchema = z.array(
  z.object({ storyKey: z.string(), criterionKey: z.string(), name: z.string() }),
);
const storiesSchema = z.array(userStorySchema);
const contractSchema = z.array(contractEndpointSchema);

export const challengeGenerationQuotaExceeded = () =>
  new ApiError(429, 'quota_exceeded', 'Daily challenge generations reached for this organization');
export const challengeEngineUnavailable = () =>
  new ApiError(503, 'internal', 'The challenge engine is not available, try again later');

/**
 * Tipo de reto según la plantilla: PRODUCT y HR son entregables, ACCOUNTING y AUDIT son CASE (ambos
 * en la plataforma); el resto, código.
 */
export function challengeTypeFor(template: ChallengeTemplateKey): ChallengeType {
  if (template === 'PRODUCT' || template === 'HR') return 'DELIVERABLE';
  if (template === 'ACCOUNTING' || template === 'AUDIT') return 'CASE';
  return 'CODE';
}

/** Corridas de validación que decide cada plantilla (QA: una sola con variantes). */
function validationPurposes(template: ChallengeTemplateKey) {
  return template === 'QA'
    ? (['VALIDATE_QA'] as const)
    : (['VALIDATE_REFERENCE', 'VALIDATE_TEMPLATE'] as const);
}

/** Acción de auditoría que cuenta para la cuota diaria de generaciones. */
const GENERATION_REQUESTED = 'challenge.generation_requested';

/** F4.6: origen del repo base que ve el reclutador (sin ids internos ni configuración). */
export function sourceView(templateSource: unknown): ChallengeSourceView | undefined {
  const parsed = challengeTemplateSourceSchema.safeParse(templateSource);
  if (!parsed.success) return undefined;
  if (parsed.data.kind === 'builtin') return { kind: 'builtin' };
  return {
    kind: 'org_repo',
    repoFullName: parsed.data.repoFullName,
    commitSha: parsed.data.commitSha,
    runtime: parsed.data.runtime,
    level: ownChallengeLevel(parsed.data.config),
  };
}

const challengeSelect = {
  id: true,
  organizationId: true,
  templateSource: true,
  jobId: true,
  type: true,
  template: true,
  status: true,
  attempt: true,
  generation: true,
  title: true,
  businessContext: true,
  stories: true,
  contract: true,
  hiddenTestNames: true,
  qaBugs: true,
  productCase: true,
  roleCase: true,
  workbookKey: true,
  caseKeyCipher: true,
  failureReason: true,
  // Reto propio: detalle accionable de algunos fallos (ver decodeFailureDetail).
  lastFeedback: true,
  promptVersion: true,
  publishedAt: true,
  updatedAt: true,
} as const;

/** Vistas F4.5b del detalle: solo la de la plantilla del reto; las otras, null. */
function roleCaseViews(
  challenge: {
    id: string;
    template: ChallengeTemplateKey;
    roleCase: unknown;
    workbookKey: string | null;
    caseKeyCipher: string | null;
  },
  hiddenKey: string | undefined,
): Pick<ChallengeDetailWithRoles, 'accounting' | 'audit' | 'hr'> {
  const views: Pick<ChallengeDetailWithRoles, 'accounting' | 'audit' | 'hr'> = {
    accounting: null,
    audit: null,
    hr: null,
  };
  if (challenge.template === 'HR') {
    const hr = generatedHrCaseSchema.safeParse(challenge.roleCase);
    views.hr = hr.success ? hr.data : null;
    return views;
  }
  const key = decryptCaseKey(challenge.caseKeyCipher, hiddenKey, challenge.id);
  const workbookAvailable = challenge.workbookKey !== null;
  if (challenge.template === 'ACCOUNTING') {
    const c = generatedAccountingCaseSchema.safeParse(challenge.roleCase);
    if (c.success) {
      views.accounting = {
        case: c.data,
        key: key?.kind === 'ACCOUNTING' ? key : null,
        workbookAvailable,
      };
    }
  }
  if (challenge.template === 'AUDIT') {
    const c = generatedAuditCaseSchema.safeParse(challenge.roleCase);
    if (c.success) {
      views.audit = { case: c.data, key: key?.kind === 'AUDIT' ? key : null, workbookAvailable };
    }
  }
  return views;
}

/**
 * Vista del reclutador. Las llaves de R2, el código de los tests, la solución y los reemplazos de
 * las fallas QA nunca salen. Los casos PRODUCT, HR, ACCOUNTING y AUDIT salen completos (rúbrica,
 * puntos clave, trampas, errores sembrados y la clave descifrada).
 */
/**
 * Sin novedades durante este tiempo, una generación en curso se da por perdida. Holgado: dos
 * corridas de validación (tope RUNNER_MAX_SECONDS cada una) más la cola de GitHub Actions.
 */
export const CHALLENGE_STALE_MS = (2 * RUNNER_MAX_SECONDS + 10 * 60) * 1000;

async function loadDetail(
  tx: Tx,
  jobId: string,
  /** HIDDEN_TESTS_KEY: descifra la clave de los CASE para el reclutador (null si no hay llave). */
  hiddenKey: string | undefined,
): Promise<ChallengeDetailWithRoles | null> {
  const challenge = await tx.challenge.findUnique({ where: { jobId }, select: challengeSelect });
  if (challenge === null) return null;
  const runs = await tx.challengeRun.findMany({
    where: {
      challengeId: challenge.id,
      generation: challenge.generation,
      purpose: { in: [...validationPurposes(challenge.template)] },
    },
    orderBy: { purpose: 'asc' },
    select: {
      purpose: true,
      outcome: true,
      passed: true,
      failed: true,
      ok: true,
      logTail: true,
      finishedAt: true,
    },
  });
  const stories = storiesSchema.safeParse(challenge.stories);
  const contract = contractSchema.safeParse(challenge.contract);
  const names = hiddenTestNamesSchema.safeParse(challenge.hiddenTestNames);
  const bugs = qaBugViewsSchema.safeParse(challenge.qaBugs);
  const productCase = generatedProductCaseSchema.safeParse(challenge.productCase);
  const source = sourceView(challenge.templateSource);
  const failureDetail = decodeFailureDetail(challenge);
  const vacancyRepo = jobRepoView(
    await tx.jobRepository.findUnique({
      where: { organizationId_jobId: { organizationId: challenge.organizationId, jobId } },
      select: jobRepoViewSelect,
    }),
  );
  return {
    id: challenge.id,
    jobId: challenge.jobId,
    type: challenge.type,
    template: challenge.template,
    status: challenge.status,
    attempt: challenge.attempt,
    title: challenge.title,
    businessContext: challenge.businessContext,
    stories: stories.success ? stories.data : [],
    contract: contract.success ? contract.data : [],
    hiddenTestNames: names.success ? names.data : [],
    validation: runs.map((run) => ({
      purpose: run.purpose,
      outcome:
        run.outcome === 'PENDING' ? 'pending' : run.outcome === 'COMPLETED' ? 'completed' : 'error',
      passed: run.passed,
      failed: run.failed,
      ok: run.ok,
      logTail: run.logTail,
      finishedAt: run.finishedAt?.toISOString() ?? null,
    })),
    failureReason: challenge.failureReason,
    promptVersion: challenge.promptVersion,
    publishedAt: challenge.publishedAt?.toISOString() ?? null,
    updatedAt: challenge.updatedAt.toISOString(),
    ...(source === undefined ? {} : { source }),
    vacancyRepo,
    ...(failureDetail === undefined ? {} : { failureDetail }),
    qa: challenge.template === 'QA' ? { bugs: bugs.success ? bugs.data : [] } : null,
    product: challenge.template === 'PRODUCT' && productCase.success ? productCase.data : null,
    ...roleCaseViews(challenge, hiddenKey),
  };
}

/**
 * Motor de retos del lado del reclutador (F4) y recepción de resultados del runner. Toda
 * consulta del reclutador corre con el contexto de su empresa (extensión + RLS).
 */
@Injectable()
export class ChallengeService implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly generator: ChallengeGenerationProcessor,
    private readonly quota: AiQuotaService,
    private readonly runner: TestRunner,
    private readonly storage: StorageService,
    private readonly grading: GradingService,
    private readonly connections: GithubConnectionService,
    private readonly jobRepos: JobRepoService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly policy: OrgPolicyService,
  ) {}

  onModuleInit(): void {
    this.runner.onUndeliverable((runId, reason) => this.markRunUndeliverable(runId, reason));
  }

  /**
   * El runner rechazó la solicitud o no pudo entregar el resultado (salida 2/3 del CLI): nadie
   * va a llamar al callback, así que la API registra la corrida como error ella misma.
   */
  async markRunUndeliverable(runId: string, reason: string): Promise<void> {
    await this.applyRunnerResult(runId, {
      runId,
      outcome: 'error',
      errorCode: 'internal',
      tests: [],
      durationMs: 0,
      logTail: `The test runner could not report this run (${reason}).`,
    });
  }

  /** URL firmada corta del Excel de un CASE de la empresa (404 si no hay reto o Excel). */
  async workbookUrl(jobId: string): Promise<SignedUrl> {
    const key = await this.db.tenant(async (tx) => {
      const challenge = await tx.challenge.findUnique({
        where: { jobId },
        select: { workbookKey: true },
      });
      return challenge?.workbookKey ?? null;
    });
    if (key === null) throw notFound('Case workbook not found');
    const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000);
    const url = await this.storage.signedGetUrl(key, SIGNED_URL_TTL_SECONDS);
    return { url, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Una generación o validación sin novedades desde hace CHALLENGE_STALE_MS quedó huérfana (el
   * runner murió sin llamar al callback, o la tarea se perdió): pasa a FAILED para que se pueda
   * regenerar. Un resultado que llegue tarde se descarta porque el reto ya no está VALIDATING.
   */
  private async expireStale(jobId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const stale = await tx.challenge.findFirst({
        where: {
          jobId,
          status: { in: ['GENERATING', 'VALIDATING'] },
          updatedAt: { lt: new Date(Date.now() - CHALLENGE_STALE_MS) },
        },
        select: { id: true, organizationId: true, generation: true },
      });
      if (stale === null) return;
      await lockChallenge(tx, stale.id);
      const updated = await tx.challenge.updateMany({
        where: {
          id: stale.id,
          generation: stale.generation,
          status: { in: ['GENERATING', 'VALIDATING'] },
        },
        data: { status: 'FAILED', failureReason: 'runner_timeout' },
      });
      if (updated.count !== 1) return;
      await audit(tx, {
        organizationId: stale.organizationId,
        actorId: null,
        action: 'challenge.failed',
        targetType: 'Challenge',
        targetId: stale.id,
        after: { reason: 'runner_timeout' },
      });
    });
  }

  async detail(jobId: string): Promise<ChallengeDetailWithRoles> {
    await this.expireStale(jobId);
    const detail = await this.db.tenant((tx) => loadDetail(tx, jobId, this.env.HIDDEN_TESTS_KEY));
    if (detail === null) throw notFound('Challenge not found');
    return detail;
  }

  /**
   * Pide una generación (nueva o regeneración antes de publicar). 409 si hay una en curso o ya
   * está publicado; 429 si la empresa agotó sus generaciones del día o su cuota de IA.
   */
  async generate(
    auth: AuthContext,
    jobId: string,
    request: ChallengeGenerateRequest = { source: { kind: 'builtin' } },
  ): Promise<ChallengeDetailWithRoles> {
    // F8: la demo trae sus retos ya publicados; generar uno gastaría IA y runner.
    await this.policy.assertNotDemo(auth.orgId);
    // Modo TECHNICAL_INTERVIEW: sin reto de código. Se corta antes de la cuota y de la IA.
    await this.assertChallengeMode(jobId);
    await this.quota.assertAvailable(auth.orgId);
    await this.expireStale(jobId);
    const now = new Date();
    // F4.6: el repo de la empresa se fija (HEAD + hiremind.yml validado) ANTES de la transacción:
    // son llamadas a GitHub. Solo vacantes API (retos HTTP; sin Playwright en F4.6).
    let orgSource: ChallengeTemplateSource | null = null;
    if (request.source.kind === 'org_repo') {
      const job = await this.db.tenant((tx) =>
        tx.job.findUnique({ where: { id: jobId }, select: { template: true } }),
      );
      if (job === null) throw notFound('Job not found');
      if (job.template !== 'API') {
        throw new ApiError(
          422,
          'validation_failed',
          'Only API jobs can use the company repository as the challenge base',
        );
      }
      if (!this.generator.ready) throw challengeEngineUnavailable();
      orgSource = await this.connections.pinForGeneration(request.source.templateId);
    }
    const result = await this.db.tenant(async (tx) => {
      const job = await tx.job.findUnique({
        where: { id: jobId },
        select: { template: true, category: true, evaluationMode: true },
      });
      if (job === null) throw notFound('Job not found');
      // Se repite dentro de la transacción: el modo pudo cambiar mientras se fijaba el repo.
      if (job.evaluationMode === 'TECHNICAL_INTERVIEW') throw challengeNotApplicable();
      // Vacantes viejas o editadas a mano: la combinación se vuelve a comprobar antes de gastar IA.
      if (
        !SUPPORTED_JOB_CATEGORIES.includes(job.category) ||
        !isTemplateAllowed(job.category, job.template)
      ) {
        throw new ApiError(
          422,
          'validation_failed',
          'This job category cannot have a challenge yet',
        );
      }
      // PRODUCT no usa el runner ni los tests cifrados: solo IA y validación semántica.
      // CODE usa el runner y los tests cifrados; CASE solo la llave de cifrado (clave de respuestas);
      // los entregables (PRODUCT, HR) solo IA y validación semántica.
      const type = challengeTypeFor(job.template);
      if (type === 'CODE' && !this.generator.ready) throw challengeEngineUnavailable();
      if (type === 'CASE' && this.env.HIDDEN_TESTS_KEY === undefined) {
        throw challengeEngineUnavailable();
      }
      const used = await tx.auditLog.count({
        where: { action: GENERATION_REQUESTED, createdAt: { gte: startOfUtcDay(now) } },
      });
      if (used >= this.env.ORG_CHALLENGE_GENERATIONS_PER_DAY) {
        throw challengeGenerationQuotaExceeded();
      }
      const existing = await tx.challenge.findUnique({
        where: { jobId },
        select: { id: true, status: true },
      });
      if (existing !== null) {
        await lockChallenge(tx, existing.id);
        const locked = await tx.challenge.findUniqueOrThrow({
          where: { id: existing.id },
          select: { status: true },
        });
        if (locked.status === 'GENERATING' || locked.status === 'VALIDATING') {
          throw conflict('A generation is already in progress');
        }
        if (locked.status === 'PUBLISHED') throw conflict('The challenge is already published');
      }
      const templateSource: ChallengeTemplateSource = orgSource ?? {
        kind: 'builtin',
        key: job.template,
      };
      if (orgSource !== null && job.template !== 'API') {
        throw conflict('The job template changed, try again');
      }
      // Una regeneración limpia el contenido anterior: nada viejo se confunde con lo nuevo.
      const reset = {
        status: 'GENERATING' as const,
        attempt: 1,
        type: challengeTypeFor(job.template),
        template: job.template,
        templateSource,
        title: null,
        businessContext: null,
        stories: [],
        contract: [],
        hiddenTestNames: [],
        testsKey: null,
        referenceKey: null,
        templateKey: null,
        bugsKey: null,
        qaBugs: [],
        productCase: Prisma.DbNull,
        roleCase: Prisma.DbNull,
        caseSeed: null,
        workbookKey: null,
        caseKeyCipher: null,
        failureReason: null,
        lastFeedback: null,
      };
      const challenge =
        existing === null
          ? await tx.challenge.create({
              data: { organizationId: auth.orgId, jobId, generation: 1, ...reset },
              select: { id: true, generation: true },
            })
          : await tx.challenge.update({
              where: { id: existing.id },
              data: { ...reset, generation: { increment: 1 } },
              select: { id: true, generation: true },
            });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: GENERATION_REQUESTED,
        targetType: 'Challenge',
        targetId: challenge.id,
        after: { jobId, generation: challenge.generation, source: templateSource.kind },
      });
      const detail = await loadDetail(tx, jobId, this.env.HIDDEN_TESTS_KEY);
      if (detail === null) throw notFound('Challenge not found');
      return { detail, challenge };
    });
    try {
      await this.generator.enqueue(auth.orgId, result.challenge.id, result.challenge.generation);
    } catch {
      await this.db.tenant((tx) =>
        tx.challenge.updateMany({
          where: { id: result.challenge.id, generation: result.challenge.generation },
          data: { status: 'FAILED', failureReason: 'enqueue_failed' },
        }),
      );
      throw challengeEngineUnavailable();
    }
    return result.detail;
  }

  /** 404 si la vacante no existe; 409 challenge_not_applicable si usa entrevista técnica por voz. */
  private async assertChallengeMode(jobId: string): Promise<void> {
    const job = await this.db.tenant((tx) =>
      tx.job.findUnique({ where: { id: jobId }, select: { evaluationMode: true } }),
    );
    if (job === null) throw notFound('Job not found');
    if (job.evaluationMode === 'TECHNICAL_INTERVIEW') throw challengeNotApplicable();
  }

  /** READY_FOR_REVIEW -> PUBLISHED (decisión del reclutador). */
  async publish(auth: AuthContext, jobId: string): Promise<ChallengeDetailWithRoles> {
    const published = await this.publishChallenge(auth, jobId);
    // El repo de la vacante nunca bloquea publicar: syncQuietly no lanza y el estado queda guardado.
    await this.jobRepos.syncQuietly(auth.orgId, jobId, auth.userId);
    return (
      (await this.db.tenant((tx) => loadDetail(tx, jobId, this.env.HIDDEN_TESTS_KEY))) ?? published
    );
  }

  vacancyFiles(auth: AuthContext, jobId: string) {
    return this.jobRepos.files(auth, jobId);
  }

  vacancyFile(auth: AuthContext, jobId: string, path: string) {
    return this.jobRepos.file(auth, jobId, path);
  }

  /** Reintento del repo de la vacante (OWNER y RECRUITER, como el resto del reto). */
  retryVacancyRepo(auth: AuthContext, jobId: string) {
    return this.jobRepos.retry(auth, jobId);
  }

  private async publishChallenge(
    auth: AuthContext,
    jobId: string,
  ): Promise<ChallengeDetailWithRoles> {
    return this.db.tenant(async (tx) => {
      // Modo TECHNICAL_INTERVIEW: un reto generado antes del cambio de modo se guarda, pero no se
      // publica (la vacante no lo usa).
      const job = await tx.job.findUnique({
        where: { id: jobId },
        select: { evaluationMode: true },
      });
      if (job === null) throw notFound('Challenge not found');
      if (job.evaluationMode === 'TECHNICAL_INTERVIEW') throw challengeNotApplicable();
      const challenge = await tx.challenge.findUnique({
        where: { jobId },
        select: { id: true, status: true },
      });
      if (challenge === null) throw notFound('Challenge not found');
      const updated = await tx.challenge.updateMany({
        where: { id: challenge.id, status: 'READY_FOR_REVIEW' },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });
      if (updated.count !== 1) throw conflict('Only a challenge ready for review can be published');
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'challenge.published',
        targetType: 'Challenge',
        targetId: challenge.id,
        before: { status: 'READY_FOR_REVIEW' },
        after: { status: 'PUBLISHED' },
      });
      const detail = await loadDetail(tx, jobId, this.env.HIDDEN_TESTS_KEY);
      if (detail === null) throw notFound('Challenge not found');
      return detail;
    });
  }

  /**
   * Resultado firmado del runner (idempotente). Guarda la corrida y, si es de la generación
   * vigente y ya llegaron ambas validaciones, decide: READY_FOR_REVIEW, regenerar o FAILED.
   * Los resultados de generaciones viejas se guardan pero no cambian el estado del reto.
   */
  async applyRunnerResult(runId: string, result: RunnerResult): Promise<void> {
    if (result.runId !== runId) throw badRequest('Run id mismatch');
    const organizationId = await this.db.authFlow(async (tx, ctx) => {
      // RLS: sin empresa en contexto, solo la corrida con ese id exacto.
      await ctx.set({ lookupId: runId });
      const row = await tx.challengeRun.findUnique({
        where: { id: runId },
        select: { organizationId: true },
      });
      return row?.organizationId ?? null;
    });
    if (organizationId === null) throw notFound('Run not found');

    const regenerate = await this.db.asOrg(organizationId, async (tx) => {
      const run = await tx.challengeRun.findUniqueOrThrow({
        where: { id: runId },
        select: { challengeId: true },
      });
      await lockChallenge(tx, run.challengeId);
      const locked = await tx.challengeRun.findUniqueOrThrow({
        where: { id: runId },
        select: { purpose: true, generation: true, outcome: true },
      });
      // Reintento del runner o entrega duplicada: ya se procesó.
      if (locked.outcome !== 'PENDING') return null;
      const challenge = await tx.challenge.findUniqueOrThrow({
        where: { id: run.challengeId },
        select: {
          id: true,
          organizationId: true,
          status: true,
          attempt: true,
          generation: true,
          template: true,
          hiddenTestNames: true,
          qaBugs: true,
          templateSource: true,
          stories: true,
        },
      });
      // Reto propio nivel 2: una sola corrida de validación (tests de la empresa, sin IA).
      const ownTests = isOwnTestsSource(challenge.templateSource);
      let ownEvaluation: OwnTestsEvaluation | null = null;
      const names = hiddenTestNamesSchema.safeParse(challenge.hiddenTestNames);
      const expected: HiddenTestName[] = names.success ? names.data : [];
      const parsedBugs = qaBugViewsSchema.safeParse(challenge.qaBugs);
      const bugs = parsedBugs.success ? parsedBugs.data : [];
      let evaluation: RunEvaluation;
      let variants: unknown[] | undefined;
      if (locked.purpose === 'VALIDATE_QA') {
        const qa = evaluateQaRun(
          result,
          expected,
          bugs.map((b) => b.key),
        );
        evaluation = qa;
        variants = (result.variants ?? []).map((v) => ({
          key: v.key,
          outcome: v.outcome,
          errorCode: v.errorCode ?? null,
          failed: v.tests.filter((t) => t.status === 'failed').length,
          tests: v.tests.length,
        }));
        // Detección por falla (solo para la generación vigente: si no, son fallas de otra).
        if (locked.generation === challenge.generation) {
          await tx.challenge.update({
            where: { id: challenge.id },
            data: {
              qaBugs: bugs.map((b) => ({
                ...b,
                detectedByReference: qa.detection[b.key] ?? false,
              })),
            },
          });
        }
      } else if (ownTests && locked.purpose === 'VALIDATE_TEMPLATE') {
        const stories = storiesSchema.safeParse(challenge.stories);
        ownEvaluation = evaluateOwnTestsRun(result, stories.success ? stories.data : []);
        evaluation = ownEvaluation;
      } else if (locked.purpose === 'GRADE') {
        // F5: la calificación necesita los tests, las variantes completas y las señales estáticas.
        evaluation = evaluateRun(locked.purpose, result, expected);
        variants = result.variants ?? [];
      } else {
        evaluation = evaluateRun(locked.purpose, result, expected);
      }
      await tx.challengeRun.update({
        where: { id: runId },
        data: {
          outcome: result.outcome === 'completed' ? 'COMPLETED' : 'ERROR',
          errorCode: result.errorCode ?? null,
          passed: evaluation.passed,
          failed: evaluation.failed,
          ok: evaluation.ok,
          results: {
            tests: result.tests,
            problems: evaluation.problems,
            ...(variants === undefined ? {} : { variants: variants as Prisma.InputJsonValue[] }),
            ...(locked.purpose === 'GRADE' && result.staticSignals !== undefined
              ? { staticSignals: result.staticSignals as Prisma.InputJsonValue }
              : {}),
          },
          logTail: result.logTail,
          durationMs: result.durationMs,
          finishedAt: new Date(),
        },
      });
      if (locked.purpose === 'GRADE') return 'grade' as const;
      if (locked.generation !== challenge.generation || challenge.status !== 'VALIDATING') {
        return null;
      }

      if (ownTests) {
        if (ownEvaluation === null) return null;
        await this.finishOwnTestsValidation(tx, organizationId, challenge, ownEvaluation);
        return null;
      }

      const runs = await tx.challengeRun.findMany({
        where: {
          challengeId: challenge.id,
          generation: challenge.generation,
          purpose: { in: [...validationPurposes(challenge.template)] },
        },
        select: { purpose: true, outcome: true, ok: true, results: true, logTail: true },
      });
      const needed = validationPurposes(challenge.template).length;
      if (runs.length < needed || runs.some((r) => r.outcome === 'PENDING')) return null;
      if (runs.every((r) => r.ok === true)) {
        await tx.challenge.update({
          where: { id: challenge.id },
          data: { status: 'READY_FOR_REVIEW', failureReason: null, lastFeedback: null },
        });
        await audit(tx, {
          organizationId,
          actorId: null,
          action: 'challenge.validated',
          targetType: 'Challenge',
          targetId: challenge.id,
          after: { generation: challenge.generation, attempt: challenge.attempt },
        });
        return null;
      }
      const feedback = runFeedback(
        runs.map((r) => ({
          purpose: r.purpose,
          problems: problemsOf(r.results),
          logTail: r.ok === true ? '' : r.logTail,
        })),
      );
      const next = await nextAttemptOrFail(tx, challenge, 'validation_failed', feedback);
      return next === null ? null : { challengeId: challenge.id, generation: next };
    });
    if (regenerate === 'grade') {
      await this.grading.onRunnerResult(organizationId, runId);
    } else if (regenerate !== null) {
      await this.generator.enqueue(organizationId, regenerate.challengeId, regenerate.generation);
    } else {
      // Reto validado: el repo de la vacante (si hay conexión) se crea o se actualiza. Nunca falla.
      await this.jobRepos.syncAfterRun(organizationId, runId);
    }
  }

  /**
   * Reto propio nivel 2: con los tests de la empresa no hay regeneración (no hay IA que corregir).
   * OK -> READY_FOR_REVIEW con los tests etiquetados como esperados; si no, FAILED
   * `own_tests_invalid` con qué corregir (failureDetail).
   */
  private async finishOwnTestsValidation(
    tx: Tx,
    organizationId: string,
    challenge: { id: string; generation: number; attempt: number },
    evaluation: OwnTestsEvaluation,
  ): Promise<void> {
    if (evaluation.ok === true) {
      await tx.challenge.update({
        where: { id: challenge.id },
        data: {
          status: 'READY_FOR_REVIEW',
          hiddenTestNames: evaluation.names.map((n) => ({ ...n })),
          failureReason: null,
          lastFeedback: null,
        },
      });
      await audit(tx, {
        organizationId,
        actorId: null,
        action: 'challenge.validated',
        targetType: 'Challenge',
        targetId: challenge.id,
        after: {
          generation: challenge.generation,
          attempt: challenge.attempt,
          level: 'own_tests',
          tests: evaluation.names.length,
        },
      });
      return;
    }
    await tx.challenge.update({
      where: { id: challenge.id },
      data: {
        status: 'FAILED',
        failureReason: 'own_tests_invalid',
        lastFeedback: encodeFailureDetail(evaluation.issues),
      },
    });
    await audit(tx, {
      organizationId,
      actorId: null,
      action: 'challenge.failed',
      targetType: 'Challenge',
      targetId: challenge.id,
      after: { reason: 'own_tests_invalid' },
    });
  }
}

const storedResultsSchema = z.object({ problems: z.array(z.string()) });

function problemsOf(results: unknown): string[] {
  const parsed = storedResultsSchema.safeParse(results);
  return parsed.success ? parsed.data.problems : [];
}
