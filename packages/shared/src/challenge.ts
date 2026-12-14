import { z } from 'zod';
import { localeSchema } from './auth.js';
import { staticSignalsSchema } from './grading-signals.js';
import {
  commitShaSchema,
  githubInstallationIdSchema,
  githubRepoFullNameSchema,
  hiremindConfigSchema,
  orgRepoRuntimeSchema,
  ownChallengeLevelSchema,
} from './hiremind-config.js';

/**
 * Contrato de F4 · Motor de retos.
 *
 * Participantes: web (reclutador y candidato), apps/api, apps/runner (sandbox de tests ocultos)
 * y la GitHub App instalada en la organización de retos (GITHUB_ORG).
 *
 * Generación (por vacante, aprobada por el reclutador):
 * 1. El reclutador pide generar el reto de una vacante. La API encola `generate-challenge`.
 * 2. El job llama a Claude con la plantilla de la vacante (Job.template: API | FULLSTACK) y
 *    obtiene, validado con Zod: contexto de negocio, 3 HUs con criterios Gherkin, contrato público,
 *    tests ocultos y una solución de referencia. Los tests ocultos dependen de la plantilla:
 *    API usa vitest (caja negra por HTTP con fetch); FULLSTACK usa Playwright (`*.spec.ts`, caja
 *    negra por la UI y el contrato HTTP; ver apps/runner/docs/fullstack.md).
 * 3. La API guarda los tests cifrados (AES-256-GCM, HIDDEN_TESTS_KEY) y la solución en R2 y pide
 *    dos corridas al runner: contra la referencia (todo debe pasar) y contra la plantilla vacía
 *    (todo test de HU debe fallar). Si algo no cuadra, regenera con el error como contexto
 *    (máximo CHALLENGE_MAX_GENERATION_ATTEMPTS intentos) o queda FAILED.
 * 4. Con la validación en verde el reto queda READY_FOR_REVIEW; el reclutador lo publica.
 *    Una vacante solo invita a la ronda de reto si su reto está PUBLISHED.
 *
 * Reto del candidato:
 * 1. El candidato registra su usuario de GitHub (la API comprueba que existe).
 * 2. Presiona "Iniciar": la App crea un repo privado desde la plantilla, sube CHALLENGE.md con
 *    las HUs y el contrato, e invita al candidato con permiso push. El reloj arranca en ese
 *    momento (startedAt) y deadlineAt = startedAt + Job.challengeMinutes.
 * 3. Cada push llega por webhook. La hora válida es la de RECEPCIÓN del webhook, nunca la fecha
 *    del commit. Un push recibido después de deadlineAt se guarda como `late` y no cuenta.
 * 4. Al vencer (tarea programada `close-challenge`) o si el candidato entrega antes, la App baja
 *    su permiso a read y se crea la entrega con el último SHA a tiempo. La ronda queda COMPLETED
 *    y la entrevista pasa a GRADING (la calificación es F5).
 *
 * Rutas del reclutador (cookie hm_at; aislamiento por organización como en F2):
 * - GET  /v1/orgs/:orgId/jobs/:jobId/challenge             -> 200 challengeDetail | 404
 * - POST /v1/orgs/:orgId/jobs/:jobId/challenge/generate    -> 202 challengeDetail
 *     409 si ya hay una generación en curso o el reto ya está PUBLISHED.
 *     429 quota_exceeded si la empresa agotó sus generaciones del día.
 * - POST /v1/orgs/:orgId/jobs/:jobId/challenge/publish     -> 200 challengeDetail (solo desde READY_FOR_REVIEW)
 *
 * Rutas del candidato (cookie hm_cs):
 * - GET  /v1/candidate/challenge             -> 200 candidateChallenge | 404 (sin ronda de reto aún)
 * - POST /v1/candidate/challenge/github      body githubUsernameRequest -> 200 candidateChallenge
 *     422 validation_failed si el usuario no existe en GitHub. Solo antes de iniciar.
 * - POST /v1/candidate/challenge/start       -> 200 candidateChallenge
 *     409 conflict si falta el usuario de GitHub, el reto no está publicado, la ronda conductual
 *     no terminó o ya se inició. Idempotente si el repo ya existe.
 * - POST /v1/candidate/challenge/submit      -> 200 candidateChallenge (entrega anticipada)
 *
 * Webhook (sin cookie; firma X-Hub-Signature-256 con GITHUB_WEBHOOK_SECRET sobre el cuerpo crudo,
 * deduplicado por X-GitHub-Delivery, rate limit):
 * - POST /v1/webhooks/github   eventos: push, ping, installation, member. Otros -> 204 ignorado.
 *
 * Jobs (Cloud Tasks -> API, OIDC como en F3):
 * - POST /internal/v1/jobs/generate-challenge   body generateChallengeJob -> 204
 * - POST /internal/v1/jobs/close-challenge      body closeChallengeJob -> 204 (idempotente)
 *
 * Runner -> API (firma HMAC como INTERNAL_SIGNATURE_HEADER pero con RUNNER_SHARED_SECRET):
 * - POST /internal/v1/runner/runs/:runId/result body runnerResult -> 202 (idempotente)
 *
 * F5 (calificación, ver grading.ts): GRADE suma `baseSha`, `referenceAppUrl` (QA) y, en el
 * resultado, `staticSignals`. Todo opcional y aditivo.
 */

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

/** Número fijo de HUs por reto, con dificultad escalonada. */
export const CHALLENGE_STORY_COUNT = 3;
/** Intentos de generación + validación antes de marcar el reto como FAILED. */
export const CHALLENGE_MAX_GENERATION_ATTEMPTS = 3;
/** Generaciones de reto por empresa y día (cada una cuesta tokens de Claude). */
export const DEFAULT_ORG_CHALLENGE_GENERATIONS_PER_DAY = 5;
/** Tope de tiempo de una corrida del runner (instalación + tests). */
export const RUNNER_MAX_SECONDS = 10 * 60;
/** Tamaño máximo de un archivo generado (tests o solución) y del conjunto. */
export const GENERATED_FILE_MAX_BYTES = 64 * 1024;
export const GENERATED_BUNDLE_MAX_BYTES = 512 * 1024;
/** Logs que el runner devuelve: solo la cola, recortada y sin secretos. */
export const RUNNER_LOG_TAIL_MAX_CHARS = 8000;

/**
 * Convención de nombres de los tests ocultos: cada `it()` (vitest) o `test()` (Playwright)
 * empieza con `[HU-n][AC-m]`.
 * Así cada resultado se mapea a su historia y criterio sin parsear código.
 */
export const HIDDEN_TEST_NAME_PATTERN = /^\[HU-(\d)\]\[AC-(\d{1,2})\]\s+\S/;

/** Usuario de GitHub: alfanumérico y guiones, sin guion al inicio/fin ni dobles, máx. 39. */
export const githubUsernameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/);

// ---------------------------------------------------------------------------------------------
// Tipos y estados
// ---------------------------------------------------------------------------------------------

/**
 * Tipo de reto (motor extensible, ver docs/plan.md "Tipos de reto"). F4 solo implementa CODE;
 * CASE y DELIVERABLE llegan en F4.5 con su propio calificador detrás de la misma interfaz.
 */
export const challengeTypeSchema = z.enum(['CODE', 'CASE', 'DELIVERABLE']);
export type ChallengeType = z.infer<typeof challengeTypeSchema>;

/**
 * Plantilla de reto (Job.template). QA y PRODUCT llegan en F4.5 (ver roles.ts); ACCOUNTING, AUDIT
 * y HR en F4.5b (ver cases.ts).
 */
export const challengeTemplateKeySchema = z.enum([
  'API',
  'FULLSTACK',
  'QA',
  'PRODUCT',
  'ACCOUNTING',
  'AUDIT',
  'HR',
]);
export type ChallengeTemplateKey = z.infer<typeof challengeTemplateKeySchema>;

/**
 * Origen del repo base del reto.
 * - `builtin`: plantillas curadas de la organización de retos (template-api, template-fullstack...).
 * - `org_repo` (F4.6): repo propio de la empresa, conectado con la GitHub App. Se fija el commit
 *   (`commitSha`) y la configuración `hiremind.yml` validada en ese commit al pedir la generación:
 *   generación, validación, repos de candidatos y calificación usan siempre ese mismo snapshot.
 *   Solo retos HTTP API en F4.6 (sin Playwright/fullstack).
 * Las filas viejas (`builtin`) siguen validando igual.
 */
export const builtinTemplateSourceSchema = z
  .object({ kind: z.literal('builtin'), key: challengeTemplateKeySchema })
  .strict();
export const orgRepoTemplateSourceSchema = z
  .object({
    kind: z.literal('org_repo'),
    /** GithubConnection de la empresa con la que se fijó el repo. */
    connectionId: z.uuid(),
    repoFullName: githubRepoFullNameSchema,
    repoId: z.number().int().positive(),
    commitSha: commitShaSchema,
    runtime: orgRepoRuntimeSchema,
    /** hiremind.yml validado en `commitSha` (lo usa el runner tal cual). */
    config: hiremindConfigSchema,
  })
  .strict();
export const challengeTemplateSourceSchema = z.discriminatedUnion('kind', [
  builtinTemplateSourceSchema,
  orgRepoTemplateSourceSchema,
]);
export type ChallengeTemplateSource = z.infer<typeof challengeTemplateSourceSchema>;
export type OrgRepoTemplateSource = z.infer<typeof orgRepoTemplateSourceSchema>;

/**
 * Estado del reto de una vacante:
 * GENERATING -> VALIDATING -> READY_FOR_REVIEW -> PUBLISHED
 * GENERATING | VALIDATING -> FAILED (se puede regenerar)
 * READY_FOR_REVIEW -> GENERATING (regenerar antes de publicar)
 */
export const challengeStatusSchema = z.enum([
  'GENERATING',
  'VALIDATING',
  'READY_FOR_REVIEW',
  'PUBLISHED',
  'FAILED',
]);
export type ChallengeStatus = z.infer<typeof challengeStatusSchema>;

export const storyDifficultySchema = z.enum(['EASY', 'MEDIUM', 'OPEN']);

// ---------------------------------------------------------------------------------------------
// Salida de la IA (validada antes de guardar nada)
// ---------------------------------------------------------------------------------------------

export const gherkinCriterionSchema = z.object({
  key: z.string().regex(/^AC-\d{1,2}$/),
  given: z.string().min(1).max(400),
  when: z.string().min(1).max(400),
  then: z.string().min(1).max(400),
});

/**
 * HU de un reto. Las generadas por la IA son siempre 3 (CHALLENGE_STORY_COUNT); las del "reto
 * propio" de la empresa (F4.6, `stories` en hiremind.yml) van de 1 a 5, por eso la clave admite
 * HU-1..HU-5.
 */
export const userStorySchema = z.object({
  key: z.string().regex(/^HU-[1-5]$/),
  title: z.string().min(3).max(120),
  narrative: z.string().min(10).max(600),
  difficulty: storyDifficultySchema,
  criteria: z.array(gherkinCriterionSchema).min(1).max(8),
});
export type UserStory = z.infer<typeof userStorySchema>;

const httpMethod = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/** Contrato público: lo único que el candidato debe respetar; el diseño interno es libre. */
export const contractEndpointSchema = z.object({
  method: httpMethod,
  path: z
    .string()
    .regex(/^\/[A-Za-z0-9/_:{}-]*$/)
    .max(120),
  summary: z.string().min(3).max(200),
  storyKeys: z.array(z.string().regex(/^HU-[1-5]$/)).min(1),
  requestExample: z.string().max(2000).optional(),
  responses: z
    .array(
      z.object({
        status: z.number().int().min(100).max(599),
        description: z.string().max(300),
        example: z.string().max(2000).optional(),
      }),
    )
    .min(1)
    .max(8),
});
export type ContractEndpoint = z.infer<typeof contractEndpointSchema>;

/** Ruta relativa segura: sin `..`, sin absolutas, solo caracteres comunes. */
export const generatedPathSchema = z.string().regex(/^(?!.*\.\.)(?!\/)[A-Za-z0-9._/-]{1,160}$/);

export const generatedFileSchema = z.object({
  path: generatedPathSchema,
  content: z.string().max(GENERATED_FILE_MAX_BYTES),
});
export type GeneratedFile = z.infer<typeof generatedFileSchema>;

export const generatedChallengeSchema = z.object({
  title: z.string().min(3).max(120),
  businessContext: z.string().min(40).max(2000),
  stories: z.array(userStorySchema).length(CHALLENGE_STORY_COUNT),
  contract: z.array(contractEndpointSchema).min(1).max(20),
  /**
   * Archivos de tests ocultos: vitest (`*.test.ts`) para API, Playwright (`*.spec.ts`) para
   * FULLSTACK. El runner los ubica en su propio directorio, fuera del workspace del candidato.
   */
  hiddenTests: z.array(generatedFileSchema).min(1).max(6),
  /** Archivos que, sobre la plantilla, forman la solución de referencia (solo bajo `src/`). */
  referenceSolution: z.array(generatedFileSchema).min(1).max(30),
});
export type GeneratedChallenge = z.infer<typeof generatedChallengeSchema>;

// ---------------------------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------------------------

/**
 * VALIDATE_QA (F4.5): corre los tests ocultos contra la referencia y contra cada variante de
 * `variants` en una sola corrida; el resultado trae `variants` con los tests de cada una.
 */
export const runnerPurposeSchema = z.enum([
  'VALIDATE_REFERENCE',
  'VALIDATE_TEMPLATE',
  'VALIDATE_QA',
  'GRADE',
]);

/** Reemplazo exacto sobre un archivo de la referencia: `find` aparece UNA sola vez. */
export const bugReplacementSchema = z.object({
  path: z.string().regex(/^src\/(?!.*\.\.)[A-Za-z0-9._/-]{1,150}$/),
  find: z.string().min(1).max(2000),
  replace: z.string().max(2000),
});

/** Variante de la app para el runner: la referencia con los reemplazos de una falla (o todas). */
export const runnerVariantSchema = z.object({
  key: z.string().regex(/^(BUG-\d{1,2}|ALL_BUGS)$/),
  replacements: z.array(bugReplacementSchema).max(40),
});
export type RunnerVariant = z.infer<typeof runnerVariantSchema>;
export type RunnerPurpose = z.infer<typeof runnerPurposeSchema>;

/**
 * F4.6 · Repo base propio en el runner. Presente solo en retos `org_repo`:
 * - VALIDATE_REFERENCE / VALIDATE_TEMPLATE: workspace `bundle`. El runner descarga el snapshot de
 *   `source` (tarball del commit con un token de la instalación `installationId`, solo lectura de
 *   contenido) y escribe encima los archivos del paquete (referencia o vacío), en vez de copiar
 *   una plantilla curada.
 * - GRADE: workspace `repo` (repo del candidato); `source` queda como referencia del snapshot.
 * En ambos casos `runtime` elige la imagen y `config` (hiremind.yml fijado al pedir la generación,
 * nunca el del repo del candidato) da install/start/port/health/workdir. Los tests ocultos son los
 * mismos de la plantilla API (vitest por HTTP con CHALLENGE_BASE_URL), sea cual sea el runtime.
 */
export const runnerOrgRepoSchema = z
  .object({
    runtime: orgRepoRuntimeSchema,
    config: hiremindConfigSchema,
    source: z
      .object({
        installationId: githubInstallationIdSchema,
        repoFullName: githubRepoFullNameSchema,
        commitSha: commitShaSchema,
      })
      .strict(),
  })
  .strict();
export type RunnerOrgRepo = z.infer<typeof runnerOrgRepoSchema>;

/**
 * Lo que la API le pide al runner. Las URLs son firmadas de R2 (GET, 15 min) o el repo + SHA
 * (solo GRADE). El runner descifra los tests con su propia copia de HIDDEN_TESTS_KEY y responde
 * firmando con RUNNER_SHARED_SECRET. Nunca recibe secretos en los inputs.
 */
export const runnerRequestSchema = z.object({
  runId: z.uuid(),
  /** Id del reto: es el AAD con el que se cifraron los tests ocultos (decryptHiddenTests). */
  challengeId: z.uuid(),
  purpose: runnerPurposeSchema,
  template: challengeTemplateKeySchema,
  workspace: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('bundle'), url: z.url() }),
    z.object({
      kind: z.literal('repo'),
      fullName: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
      sha: z.string().regex(/^[0-9a-f]{40}$/),
      /**
       * F4.6: instalación de la App dueña del repo (repos de candidatos que viven en la
       * organización de la empresa). Sin valor: la instalación de la organización de retos.
       */
      installationId: githubInstallationIdSchema.optional(),
    }),
  ]),
  hiddenTestsUrl: z.url(),
  callbackUrl: z.url(),
  /**
   * VALIDATE_QA: variantes a probar además de la app del workspace. GRADE de QA (F5): una variante
   * por falla sola (sin ALL_BUGS), contra las que corren los tests del candidato.
   */
  variants: z.array(runnerVariantSchema).max(10).optional(),
  /**
   * F5, solo GRADE: commit de la App con CHALLENGE.md (CandidateRepo.baseSha). El historial de
   * commits de `staticSignals` es baseSha..sha.
   */
  baseSha: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
  /**
   * F5, solo GRADE de QA: URL firmada de R2 con el paquete de la app de referencia
   * (encodeBundle). La app y sus variantes salen de aquí, nunca del repo del candidato.
   */
  referenceAppUrl: z.url().optional(),
  /** F4.6: solo retos sobre el repo propio de la empresa (ver runnerOrgRepoSchema). */
  orgRepo: runnerOrgRepoSchema.optional(),
});
export type RunnerRequest = z.infer<typeof runnerRequestSchema>;

export const testCaseStatusSchema = z.enum(['passed', 'failed', 'skipped']);

export const testCaseResultSchema = z.object({
  storyKey: z
    .string()
    .regex(/^HU-[1-5]$/)
    .nullable(),
  criterionKey: z
    .string()
    .regex(/^AC-\d{1,2}$/)
    .nullable(),
  name: z.string().max(300),
  status: testCaseStatusSchema,
  durationMs: z.number().int().nonnegative(),
  /** Mensaje de fallo recortado (máx. 500 caracteres). */
  message: z.string().max(500).optional(),
});
export type TestCaseResult = z.infer<typeof testCaseResultSchema>;

export const runnerResultSchema = z.object({
  runId: z.uuid(),
  /** completed: los tests corrieron (pasen o no). error: falló instalar, arrancar o el tiempo. */
  outcome: z.enum(['completed', 'error']),
  errorCode: z
    .enum(['install_failed', 'start_failed', 'timeout', 'tests_unreadable', 'internal'])
    .optional(),
  tests: z.array(testCaseResultSchema).max(200),
  durationMs: z.number().int().nonnegative(),
  logTail: z.string().max(RUNNER_LOG_TAIL_MAX_CHARS),
  /**
   * VALIDATE_QA y GRADE de QA: resultado por variante (`tests` de arriba es el de la referencia;
   * en GRADE de QA son los tests del candidato).
   */
  variants: z
    .array(
      z.object({
        key: z.string().regex(/^(BUG-\d{1,2}|ALL_BUGS)$/),
        outcome: z.enum(['completed', 'error']),
        errorCode: z
          .enum(['install_failed', 'start_failed', 'timeout', 'tests_unreadable', 'internal'])
          .optional(),
        tests: z.array(testCaseResultSchema).max(200),
      }),
    )
    .max(10)
    .optional(),
  /** F5, solo GRADE de API/FULLSTACK/QA: señales estáticas del repo (ver grading-signals.ts). */
  staticSignals: staticSignalsSchema.optional(),
});
export type RunnerResult = z.infer<typeof runnerResultSchema>;

// ---------------------------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------------------------

export const generateChallengeJobSchema = z.object({
  organizationId: z.uuid(),
  challengeId: z.uuid(),
  /** Número de generación (para deduplicar tareas y descartar resultados viejos). */
  generation: z.number().int().positive(),
});
export type GenerateChallengeJob = z.infer<typeof generateChallengeJobSchema>;

/**
 * Cierre al vencer el plazo. CODE: repo del candidato. DELIVERABLE (F4.5) y CASE (F4.5b): entrega
 * en la plataforma (fila Deliverable; se entrega el último borrador guardado). Mismo job y ruta.
 */
export const closeChallengeJobSchema = z.union([
  z.object({ organizationId: z.uuid(), candidateRepoId: z.uuid() }).strict(),
  z.object({ organizationId: z.uuid(), deliverableId: z.uuid() }).strict(),
]);
export type CloseChallengeJob = z.infer<typeof closeChallengeJobSchema>;

// ---------------------------------------------------------------------------------------------
// Respuestas de la API
// ---------------------------------------------------------------------------------------------

export const validationRunSummarySchema = z.object({
  purpose: runnerPurposeSchema,
  outcome: z.enum(['pending', 'completed', 'error']),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** ¿Cumplió lo esperado? (referencia: todo pasa; plantilla: todo test de HU falla). */
  ok: z.boolean().nullable(),
  logTail: z.string(),
  finishedAt: z.iso.datetime().nullable(),
});

/** Un motivo accionable de fallo del reto propio: a qué HU apunta (o null) y por qué. */
export const challengeFailureDetailSchema = z.object({
  storyKey: z
    .string()
    .regex(/^HU-[1-5]$/)
    .nullable(),
  message: z.string().min(1).max(500),
});
export type ChallengeFailureDetail = z.infer<typeof challengeFailureDetailSchema>;

/** F4.6: origen del repo base que ve el reclutador (sin ids internos ni configuración). */
export const challengeSourceViewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('builtin') }),
  z.object({
    kind: z.literal('org_repo'),
    repoFullName: githubRepoFullNameSchema,
    commitSha: commitShaSchema,
    runtime: orgRepoRuntimeSchema,
    /** Reto propio detectado de hiremind.yml (opcional: filas y clientes viejos no lo traen). */
    level: ownChallengeLevelSchema.optional(),
  }),
]);
export type ChallengeSourceView = z.infer<typeof challengeSourceViewSchema>;

/**
 * Repositorio de la vacante en la organización de GitHub de la empresa (solo con conexión ACTIVE).
 * `fullName` ya validado (`owner/name`): la web arma la URL a partir de él, nunca de texto libre.
 * `errorCode` es un código controlado (nunca el mensaje de GitHub).
 */
export const jobRepoStatusSchema = z.enum(['PENDING', 'SYNCED', 'FAILED']);
export type JobRepoStatus = z.infer<typeof jobRepoStatusSchema>;
export const jobRepoErrorCodeSchema = z.enum([
  'github_unavailable',
  'github_denied',
  'template_unavailable',
  'content_unavailable',
  'internal',
]);
export type JobRepoErrorCode = z.infer<typeof jobRepoErrorCodeSchema>;
export const jobRepoViewSchema = z.object({
  status: jobRepoStatusSchema,
  fullName: githubRepoFullNameSchema,
  errorCode: jobRepoErrorCodeSchema.nullable(),
  lastSyncedAt: z.iso.datetime().nullable(),
  lastSyncedSha: commitShaSchema.nullable(),
});
export type JobRepoView = z.infer<typeof jobRepoViewSchema>;

/** Rama de entrega de los repos nuevos de candidatos: solo sus pushes cuentan; `main` queda intacta. */
export const CANDIDATE_DELIVERY_BRANCH = 'solution';

/** Archivo del árbol inicial del repo de la vacante (solo lo que ve el candidato). */
export const VACANCY_FILES_MAX = 300;
export const VACANCY_FILE_MAX_BYTES = 64 * 1024;
export const vacancyFileQuerySchema = z.object({ path: z.string().min(1).max(300) }).strict();
export const vacancyFilesResponseSchema = z.object({
  files: z
    .array(z.object({ path: z.string().min(1).max(300), size: z.number().int().nonnegative() }))
    .max(VACANCY_FILES_MAX),
  truncated: z.boolean(),
  /** README (CHALLENGE.md) tal cual está en el repo, como texto. */
  readme: z.string().max(VACANCY_FILE_MAX_BYTES).nullable(),
});
export type VacancyFilesResponse = z.infer<typeof vacancyFilesResponseSchema>;
export const vacancyFileResponseSchema = z.object({
  path: z.string().min(1).max(300),
  content: z.string().max(VACANCY_FILE_MAX_BYTES),
  truncated: z.boolean(),
});
export type VacancyFileResponse = z.infer<typeof vacancyFileResponseSchema>;

/** Vista del reclutador. Nunca incluye el código de los tests ni de la solución de referencia. */
export const challengeDetailSchema = z.object({
  id: z.uuid(),
  jobId: z.uuid(),
  type: challengeTypeSchema,
  template: challengeTemplateKeySchema,
  status: challengeStatusSchema,
  attempt: z.number().int().nonnegative(),
  title: z.string().nullable(),
  businessContext: z.string().nullable(),
  stories: z.array(userStorySchema),
  contract: z.array(contractEndpointSchema),
  /** Nombres de los tests ocultos por HU y criterio (sin código). */
  hiddenTestNames: z.array(
    z.object({ storyKey: z.string(), criterionKey: z.string(), name: z.string() }),
  ),
  validation: z.array(validationRunSummarySchema),
  failureReason: z.string().nullable(),
  promptVersion: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
  /** F4.6: origen del repo base (opcional: los clientes viejos no lo esperan). */
  source: challengeSourceViewSchema.optional(),
  /** Repo de la vacante en la organización de la empresa (opcional: sin conexión no existe). */
  vacancyRepo: jobRepoViewSchema.nullable().optional(),
  /**
   * Reto propio (F4.6): motivos accionables de un fallo de generación, por historia (p. ej. una HU
   * de la empresa demasiado ambigua para probarla). Solo con status FAILED y esos motivos.
   */
  failureDetail: z.array(challengeFailureDetailSchema).max(20).optional(),
});
export type ChallengeDetail = z.infer<typeof challengeDetailSchema>;

export const githubUsernameRequestSchema = z.object({ username: githubUsernameSchema }).strict();

export const pushEventViewSchema = z.object({
  sha: z.string(),
  receivedAt: z.iso.datetime(),
  late: z.boolean(),
  commitCount: z.number().int().nonnegative(),
});

export const candidateChallengeStatusSchema = z.enum([
  'LOCKED', // la ronda conductual no terminó o el reto no está publicado
  'READY', // puede registrar GitHub e iniciar
  'IN_PROGRESS',
  'SUBMITTED',
]);

export const candidateChallengeSchema = z.object({
  status: candidateChallengeStatusSchema,
  language: localeSchema,
  durationMinutes: z.number().int().positive(),
  aiAllowed: z.boolean(),
  title: z.string().nullable(),
  businessContext: z.string().nullable(),
  /** Visibles solo desde IN_PROGRESS (no se adelantan antes de que corra el reloj). */
  stories: z.array(userStorySchema),
  contract: z.array(contractEndpointSchema),
  githubUsername: z.string().nullable(),
  repoUrl: z.url().nullable(),
  /**
   * Rama en la que se entrega (y desde la que se abre el PR hacia la rama por defecto). null/ausente
   * = repo anterior a este cambio: cuenta la rama por defecto.
   */
  deliveryBranch: z.string().min(1).max(100).nullable().optional(),
  startedAt: z.iso.datetime().nullable(),
  deadlineAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime().nullable(),
  /** SHA que cuenta como entrega (último push a tiempo). */
  submittedSha: z.string().nullable(),
  pushes: z.array(pushEventViewSchema),
});
export type CandidateChallenge = z.infer<typeof candidateChallengeSchema>;

/** Resumen del reto dentro de GET /v1/candidate/interview (null si la vacante no tiene reto). */
export const candidateChallengeSummarySchema = z.object({
  status: candidateChallengeStatusSchema,
  deadlineAt: z.iso.datetime().nullable(),
  /**
   * F4.5: para enrutar al candidato (CODE -> /challenge, DELIVERABLE -> /deliverable,
   * CASE -> /case desde F4.5b).
   */
  challengeType: challengeTypeSchema,
  template: challengeTemplateKeySchema,
});
export type CandidateChallengeSummary = z.infer<typeof candidateChallengeSummarySchema>;
