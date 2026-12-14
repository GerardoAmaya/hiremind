import {
  candidateChallengeSchema as f4CandidateChallengeSchema,
  challengeDetailWithRolesSchema,
  challengeTemplateKeySchema,
  signedUrlSchema,
  jobRepoViewSchema,
  vacancyFileResponseSchema,
  vacancyFilesResponseSchema,
  type JobRepoView,
  type VacancyFileResponse,
  type VacancyFilesResponse,
  type CandidateChallenge as F4CandidateChallenge,
  type ChallengeGenerateRequest,
  type ChallengeDetailWithRoles,
  type ChallengeTemplateKey,
  type SignedUrl,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';
import { isApiError } from './errors';

const seg = encodeURIComponent;

/**
 * F4.5: el detalle del reclutador trae `qa`, `product` (y desde F4.5b `accounting`, `audit` o `hr`) según la plantilla
 * (challengeDetailWithRolesSchema). Se reexporta con el nombre de F4 para no tocar a los usuarios.
 */
export type ChallengeDetail = ChallengeDetailWithRoles;
const challengeDetailSchema = challengeDetailWithRolesSchema;

/**
 * Supuesto F4.5: GET /candidate/challenge puede traer la plantilla (QA cambia los textos). Es
 * opcional: sin ella se muestra el reto de código de F4. Un valor desconocido se ignora.
 */
export const candidateChallengeSchema = f4CandidateChallengeSchema.extend({
  template: challengeTemplateKeySchema.optional().catch(undefined),
});
export type CandidateChallenge = F4CandidateChallenge & { template?: ChallengeTemplateKey };

/** Endpoints de F4 · motor de retos (packages/shared/src/challenge.ts). */
export function createChallengeApi(client: ApiClient = apiClient) {
  const base = (orgId: string, jobId: string) => `/orgs/${seg(orgId)}/jobs/${seg(jobId)}/challenge`;
  const candidate = (path: string, body?: unknown): Promise<CandidateChallenge> =>
    client.json(`/candidate/challenge${path}`, {
      method: 'POST',
      body,
      schema: candidateChallengeSchema,
      refreshOnUnauthorized: false,
    });

  return {
    /** Reclutador: reto de la vacante (404 si todavía no se generó). */
    detail(orgId: string, jobId: string, signal?: AbortSignal): Promise<ChallengeDetail> {
      return client.json(base(orgId, jobId), { schema: challengeDetailSchema, signal });
    },
    /**
     * 202: encola la generación. 409 si ya hay una en curso o está publicado; 429 por cuota.
     * F4.6: `request` elige el origen (`builtin` u `org_repo`); sin cuerpo = plantilla builtin. Con
     * `org_repo`, 409 si la conexión no está ACTIVE o el repo no está validado y 422 si no es API.
     */
    generate(
      orgId: string,
      jobId: string,
      request?: ChallengeGenerateRequest,
    ): Promise<ChallengeDetail> {
      return client.json(`${base(orgId, jobId)}/generate`, {
        method: 'POST',
        body: request,
        schema: challengeDetailSchema,
      });
    },
    /** F4.5b: URL firmada y corta del Excel de un reto CASE (404 si no hay). */
    workbook(orgId: string, jobId: string): Promise<SignedUrl> {
      return client.json(`${base(orgId, jobId)}/workbook`, { schema: signedUrlSchema });
    },
    /** Reintenta crear o actualizar el repo de la vacante en la organización de la empresa. */
    retryRepository(orgId: string, jobId: string): Promise<JobRepoView> {
      return client.json(`${base(orgId, jobId)}/repository/retry`, {
        method: 'POST',
        schema: jobRepoViewSchema,
      });
    },
    /** Visor de solo lectura: archivos del árbol inicial (copia guardada, nunca GitHub). */
    vacancyFiles(
      orgId: string,
      jobId: string,
      signal?: AbortSignal,
    ): Promise<VacancyFilesResponse> {
      return client.json(`${base(orgId, jobId)}/repository/files`, {
        schema: vacancyFilesResponseSchema,
        signal,
      });
    },
    vacancyFile(orgId: string, jobId: string, path: string): Promise<VacancyFileResponse> {
      const query = new URLSearchParams({ path }).toString();
      return client.json(`${base(orgId, jobId)}/repository/file?${query}`, {
        schema: vacancyFileResponseSchema,
      });
    },
    /** Solo desde READY_FOR_REVIEW. */
    publish(orgId: string, jobId: string): Promise<ChallengeDetail> {
      return client.json(`${base(orgId, jobId)}/publish`, {
        method: 'POST',
        schema: challengeDetailSchema,
      });
    },

    /** Candidato (cookie hm_cs, sin refresh): 404 si aún no hay ronda de reto. */
    current(signal?: AbortSignal): Promise<CandidateChallenge> {
      return client.json('/candidate/challenge', {
        schema: candidateChallengeSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    /** 422 si el usuario no existe en GitHub. */
    registerGithub(username: string): Promise<CandidateChallenge> {
      return candidate('/github', { username });
    },
    /** Arranca el reloj. 409 si falta GitHub, no está publicado o ya se inició. */
    start(): Promise<CandidateChallenge> {
      return candidate('/start');
    },
    submit(): Promise<CandidateChallenge> {
      return candidate('/submit');
    },
  };
}

export type ChallengeApi = ReturnType<typeof createChallengeApi>;
export const challengeApi = createChallengeApi();

/**
 * Error de una acción del reto -> mensaje.
 * - conflict (409): el estado cambió (generación en curso, ya publicado, ya iniciado...).
 * - quota (429 quota_exceeded): la empresa agotó sus generaciones del día.
 * - rate_limited (429): demasiados intentos seguidos.
 * - github_not_found (422): el usuario de GitHub no existe. La API manda `validation_failed`,
 *   que no está en la lista blanca de códigos, así que se reconoce por el estado HTTP.
 * - session (401/403): sesión perdida o rol sin permiso.
 */
export type ChallengeErrorKind =
  | 'conflict'
  | 'quota'
  | 'rate_limited'
  | 'github_not_found'
  | 'not_found'
  | 'session'
  | 'forbidden'
  | 'network'
  | 'generic';

export function challengeErrorKind(error: unknown): ChallengeErrorKind {
  if (!isApiError(error)) return 'generic';
  if (error.status === 422) return 'github_not_found';
  switch (error.code) {
    case 'conflict':
      return 'conflict';
    case 'quota_exceeded':
      return 'quota';
    case 'rate_limited':
      return 'rate_limited';
    case 'not_found':
      return 'not_found';
    case 'unauthorized':
      return 'session';
    case 'forbidden':
      return 'forbidden';
    case 'network':
      return 'network';
    default:
      return 'generic';
  }
}
