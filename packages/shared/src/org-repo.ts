import { z } from 'zod';
import {
  CHALLENGE_STORY_COUNT,
  contractEndpointSchema,
  GENERATED_FILE_MAX_BYTES,
  generatedFileSchema,
  userStorySchema,
} from './challenge.js';
import {
  commitShaSchema,
  githubRepoFullNameSchema,
  HIREMIND_CONFIG_FILE,
  hiremindConfigSchema,
  ORG_REPO_REFERENCE_MAX_FILES,
  OWN_STORIES_MAX,
} from './hiremind-config.js';
import { ownStoryIssueSchema } from './own-stories.js';

/**
 * Contrato de F4.6 · Repo base propio de la empresa (opcional).
 *
 * Conexión (solo OWNER escribe; RECRUITER lee). Cookie hm_at y aislamiento por organización:
 * - GET    /v1/github/connection           -> 200 githubConnectionResponse
 * - GET    /v1/github/install              -> 302 a github.com/apps/<slug>/installations/new?state=…
 *     Fija la cookie firmada `hm_gh_state` (httpOnly, SameSite=Lax, 10 min) atada a empresa+usuario.
 * - GET    /v1/github/setup?code&installation_id&setup_action&state
 *     Callback de GitHub (Setup URL, con "Request user authorization (OAuth) during installation").
 *     Verifica la cookie de estado, canjea `code` por un token de usuario y solo acepta la
 *     instalación si aparece en GET /user/installations de ESE usuario (prueba de propiedad).
 *     -> 302 a {WEB}/settings/github?result=<githubSetupResult>
 * - GET    /v1/github/repos?page=n         -> 200 githubRepoListResponse (repos que ve la instalación)
 * - PUT    /v1/github/connection/repo      body selectGithubRepoRequest -> 200 githubConnection
 *     Elige y valida el repo (hiremind.yml en la HEAD de la rama por defecto, topes de tamaño y de
 *     archivos). La validación queda en `lastValidation` (ok o lista de problemas tipados).
 * - PUT    /v1/github/connection/home      body setCandidateRepoHomeRequest -> 200 githubConnection
 * - DELETE /v1/github/connection           -> 204 (desconecta; la App sigue instalada en GitHub)
 * Sin GITHUB_APP_SLUG / GITHUB_APP_CLIENT_ID / GITHUB_APP_CLIENT_SECRET la función queda
 * desactivada: GET connection responde `enabled: false` y el resto 503.
 *
 * Generación de un reto sobre el repo (reclutador):
 * - POST /v1/orgs/:orgId/jobs/:jobId/challenge/generate  body challengeGenerateRequest (opcional)
 *     `{ source: { kind: 'org_repo' } }` usa el repo conectado y validado de la empresa: la API fija
 *     el commit HEAD y su hiremind.yml en templateSource. Sin cuerpo = plantilla builtin de la vacante.
 *     409 si la conexión no está ACTIVE o el repo no está validado; 422 si la vacante no es API.
 */

export const githubAccountTypeSchema = z.enum(['Organization', 'User']);
export const githubConnectionStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']);
export type GithubConnectionStatus = z.infer<typeof githubConnectionStatusSchema>;
/** Dónde viven los repos de los candidatos: organización de HireMind o la de la empresa. */
export const candidateRepoHomeSchema = z.enum(['HIREMIND', 'ORG']);
export type CandidateRepoHome = z.infer<typeof candidateRepoHomeSchema>;

// ---------------------------------------------------------------------------------------------
// Validación del repo
// ---------------------------------------------------------------------------------------------

export const repoValidationIssueSchema = z.discriminatedUnion('code', [
  /** No hay hiremind.yml en la raíz (o pasa del tope de tamaño). */
  z.object({ code: z.literal('missing_config') }),
  /** YAML inválido o que no cumple hiremindConfigSchema. `path` vacío = el documento entero. */
  z.object({
    code: z.literal('invalid_config'),
    issues: z
      .array(
        z.object({
          path: z.array(z.union([z.string().max(100), z.number().int()])).max(10),
          message: z.string().max(300),
        }),
      )
      .min(1)
      .max(20),
  }),
  z.object({
    code: z.literal('too_large'),
    bytes: z.number().int().nonnegative(),
    maxBytes: z.number().int().positive(),
  }),
  z.object({
    code: z.literal('too_many_files'),
    files: z.number().int().nonnegative(),
    maxFiles: z.number().int().positive(),
  }),
  /** `runtime` es un texto, pero no uno de ORG_REPO_RUNTIMES. */
  z.object({ code: z.literal('unsupported_runtime'), runtime: z.string().max(50) }),
  /** La instalación ya no ve el repo (quitado de la App, borrado o sin permiso). */
  z.object({ code: z.literal('not_accessible') }),
  /** Reto propio: el markdown de `stories` no existe en el commit (o pasa del tope). */
  z.object({ code: z.literal('stories_missing'), path: z.string().max(200) }),
  /** Reto propio: el markdown de `stories` no cumple el formato (ver own-stories.ts). */
  z.object({
    code: z.literal('stories_invalid'),
    path: z.string().max(200).nullable(),
    issues: z.array(ownStoryIssueSchema).min(1).max(20),
  }),
  /** Reto propio nivel 2: la carpeta `hidden_tests` no tiene archivos en el commit. */
  z.object({ code: z.literal('hidden_tests_missing'), path: z.string().max(200) }),
]);
export type RepoValidationIssue = z.infer<typeof repoValidationIssueSchema>;

export const repoValidationResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    commitSha: commitShaSchema,
    config: hiremindConfigSchema,
    files: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    /** Reto propio: cuántas HUs de la empresa se leyeron (ausente = la IA escribe las HUs). */
    storyCount: z.number().int().min(1).max(5).optional(),
    /** Reto propio nivel 2: archivos en `hidden_tests` (nunca llegan al repo del candidato). */
    hiddenTestFiles: z.number().int().min(1).optional(),
    checkedAt: z.iso.datetime(),
  }),
  z.object({
    ok: z.literal(false),
    commitSha: commitShaSchema.nullable(),
    issues: z.array(repoValidationIssueSchema).min(1).max(10),
    checkedAt: z.iso.datetime(),
  }),
]);
export type RepoValidationResult = z.infer<typeof repoValidationResultSchema>;

// ---------------------------------------------------------------------------------------------
// Conexión
// ---------------------------------------------------------------------------------------------

export const githubConnectionSchema = z.object({
  id: z.uuid(),
  accountLogin: z.string().min(1).max(39),
  accountType: githubAccountTypeSchema,
  status: githubConnectionStatusSchema,
  candidateRepoHome: candidateRepoHomeSchema,
  /** Repo elegido como base (null hasta elegirlo). */
  repo: z
    .object({
      id: z.number().int().positive(),
      fullName: githubRepoFullNameSchema,
      defaultBranch: z.string().min(1).max(255),
    })
    .nullable(),
  /** Resultado de la última validación del repo elegido (null si nunca se validó). */
  lastValidation: repoValidationResultSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type GithubConnection = z.infer<typeof githubConnectionSchema>;

export const githubConnectionResponseSchema = z.object({
  /** false si la API no tiene configurada la App para empresas (slug, client id y secreto). */
  enabled: z.boolean(),
  connection: githubConnectionSchema.nullable(),
});
export type GithubConnectionResponse = z.infer<typeof githubConnectionResponseSchema>;

/** Resultado del callback de instalación (query `result` del redirect a la web). */
export const githubSetupResultSchema = z.enum([
  'connected',
  /** Cookie de estado ausente, vencida o que no coincide. */
  'invalid_state',
  /** La instalación no pertenece al usuario que autorizó (o el canje del código falló). */
  'not_authorized',
  /** La instalación ya está conectada a otra empresa. */
  'already_bound',
  /** El usuario canceló o GitHub no devolvió lo esperado. */
  'cancelled',
  'unavailable',
]);
export type GithubSetupResult = z.infer<typeof githubSetupResultSchema>;

/** Ruta de la web a la que vuelve el callback: `${WEB_BASE_URL}${GITHUB_SETTINGS_PATH}?result=`. */
export const GITHUB_SETTINGS_PATH = '/settings/github';

export const githubRepoListItemSchema = z.object({
  id: z.number().int().positive(),
  fullName: githubRepoFullNameSchema,
  private: z.boolean(),
  defaultBranch: z.string().min(1).max(255),
  /** ¿Es el repo elegido por la empresa? */
  selected: z.boolean(),
});
export type GithubRepoListItem = z.infer<typeof githubRepoListItemSchema>;

/** Página de repos de la instalación (máx. GITHUB_REPOS_PAGE_SIZE por página, máx. 10 páginas). */
export const GITHUB_REPOS_PAGE_SIZE = 50;
export const GITHUB_REPOS_MAX_PAGE = 10;
export const githubRepoListQuerySchema = z
  .object({ page: z.coerce.number().int().min(1).max(GITHUB_REPOS_MAX_PAGE).default(1) })
  .strict();
export const githubRepoListResponseSchema = z.object({
  items: z.array(githubRepoListItemSchema).max(GITHUB_REPOS_PAGE_SIZE),
  page: z.number().int().positive(),
  hasMore: z.boolean(),
});
export type GithubRepoListResponse = z.infer<typeof githubRepoListResponseSchema>;

export const selectGithubRepoRequestSchema = z
  .object({ repoId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
  .strict();
export type SelectGithubRepoRequest = z.infer<typeof selectGithubRepoRequestSchema>;

/**
 * Biblioteca de plantillas de la empresa: repos de su organización importados y validados.
 * - GET    /v1/github/templates          -> githubTemplateListResponse (OWNER y RECRUITER)
 * - POST   /v1/github/templates          body importGithubTemplateRequest -> 201 githubTemplate (OWNER)
 * - POST   /v1/github/templates/:id/revalidate -> 200 githubTemplate (OWNER)
 * - DELETE /v1/github/templates/:id      -> 204 (OWNER)
 */
export const GITHUB_TEMPLATES_MAX = 10;
export const githubTemplateSchema = z.object({
  id: z.uuid(),
  repo: z.object({
    id: z.number().int().positive(),
    fullName: githubRepoFullNameSchema,
    defaultBranch: z.string().min(1).max(255),
  }),
  /** Resultado de la última validación (null si nunca se validó). */
  lastValidation: repoValidationResultSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type GithubTemplate = z.infer<typeof githubTemplateSchema>;
export const githubTemplateListResponseSchema = z.object({
  items: z.array(githubTemplateSchema).max(GITHUB_TEMPLATES_MAX),
  max: z.number().int().positive(),
});
export type GithubTemplateListResponse = z.infer<typeof githubTemplateListResponseSchema>;
export const importGithubTemplateRequestSchema = z
  .object({ repoId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
  .strict();
export type ImportGithubTemplateRequest = z.infer<typeof importGithubTemplateRequestSchema>;

export const setCandidateRepoHomeRequestSchema = z
  .object({ candidateRepoHome: candidateRepoHomeSchema })
  .strict();
export type SetCandidateRepoHomeRequest = z.infer<typeof setCandidateRepoHomeRequestSchema>;

/**
 * Cuerpo (opcional) de POST .../challenge/generate. `builtin` = plantilla de la vacante
 * (Job.template); `org_repo` = repo conectado y validado de la empresa (solo vacantes API).
 */
export const challengeGenerateRequestSchema = z
  .object({
    source: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('builtin') }).strict(),
        // `templateId` (opcional): plantilla importada de la empresa que sirve de base para ESTA
        // vacante; sin él se usa el repo base guardado en la conexión (clientes viejos).
        z.object({ kind: z.literal('org_repo'), templateId: z.uuid().optional() }).strict(),
      ])
      .default({ kind: 'builtin' }),
  })
  .strict();
export type ChallengeGenerateRequest = z.infer<typeof challengeGenerateRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Salida de la IA sobre el repo de la empresa (prompt org-repo-challenge)
// ---------------------------------------------------------------------------------------------

/**
 * Ruta que puede escribir la solución de referencia sobre el snapshot: relativa, segmentos simples,
 * sin `..`, sin `/` inicial ni `//`, y nunca dentro de `.git/` o `.github/` ni sobre hiremind.yml.
 * Máx. 160 caracteres: la referencia viaja en el mismo paquete que decodeBundle (generatedPathSchema).
 */
export const orgRepoFilePathSchema = z
  .string()
  .max(160)
  .regex(/^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/, 'invalid path')
  .refine((p) => !/^\.git(?:hub)?(?:\/|$)/i.test(p), 'must not touch .git or .github')
  .refine((p) => p.toLowerCase() !== HIREMIND_CONFIG_FILE, 'must not overwrite hiremind.yml');

export const orgRepoFileWriteSchema = z.object({
  path: orgRepoFilePathSchema,
  content: z.string().max(GENERATED_FILE_MAX_BYTES),
});
export type OrgRepoFileWrite = z.infer<typeof orgRepoFileWriteSchema>;

/**
 * Reto generado sobre el repo de la empresa. Tests ocultos con el mismo formato que la plantilla
 * API (vitest por HTTP con CHALLENGE_BASE_URL), así el arnés del runner se reutiliza en cualquier
 * runtime. La referencia es un conjunto acotado de escrituras de archivos completos.
 */
export const generatedOrgRepoChallengeSchema = z.object({
  title: z.string().min(3).max(120),
  businessContext: z.string().min(40).max(2000),
  stories: z.array(userStorySchema).length(CHALLENGE_STORY_COUNT),
  contract: z.array(contractEndpointSchema).min(1).max(20),
  hiddenTests: z.array(generatedFileSchema).min(1).max(6),
  referenceSolution: z.array(orgRepoFileWriteSchema).min(1).max(ORG_REPO_REFERENCE_MAX_FILES),
});
export type GeneratedOrgRepoChallenge = z.infer<typeof generatedOrgRepoChallengeSchema>;

// ---------------------------------------------------------------------------------------------
// Reto propio · nivel 1: la IA escribe SOLO tests (+ referencia) para las HUs de la empresa
// (prompt org-repo-story-tests). Raíz de objeto (las salidas estructuradas no admiten uniones en
// la raíz): `verdict` decide qué campos cuentan.
// ---------------------------------------------------------------------------------------------

/** Por qué una HU de la empresa no se puede probar de forma objetiva (texto para la empresa). */
export const untestableStorySchema = z.object({
  storyKey: z.string().regex(/^HU-[1-5]$/),
  reason: z.string().min(10).max(400),
});
export type UntestableStory = z.infer<typeof untestableStorySchema>;

export const generatedOwnStoryTestsSchema = z.object({
  /**
   * `testable`: vienen contrato, tests y referencia. `untestable`: alguna HU es demasiado ambigua
   * para escribir tests objetivos; `untestable` dice cuál y por qué, y la generación falla de
   * forma controlada (nunca se adivina ni se reescribe la HU).
   */
  verdict: z.enum(['testable', 'untestable']),
  untestable: z.array(untestableStorySchema).max(OWN_STORIES_MAX),
  title: z.string().min(3).max(120),
  businessContext: z.string().min(40).max(2000),
  contract: z.array(contractEndpointSchema).max(20),
  hiddenTests: z.array(generatedFileSchema).max(6),
  referenceSolution: z.array(orgRepoFileWriteSchema).max(ORG_REPO_REFERENCE_MAX_FILES),
});
export type GeneratedOwnStoryTests = z.infer<typeof generatedOwnStoryTestsSchema>;
