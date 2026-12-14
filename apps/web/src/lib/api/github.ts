import {
  githubConnectionResponseSchema,
  githubConnectionSchema,
  githubRepoListResponseSchema,
  githubTemplateListResponseSchema,
  githubTemplateSchema,
  type CandidateRepoHome,
  type GithubConnection,
  type GithubConnectionResponse,
  type GithubRepoListResponse,
  type GithubTemplate,
  type GithubTemplateListResponse,
  type SelectGithubRepoRequest,
  type SetCandidateRepoHomeRequest,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';
import { isApiError } from './errors';

/**
 * Inicio de la instalación de la GitHub App: navegación completa del navegador (no fetch), porque la
 * API responde 302 hacia github.com y fija la cookie de estado `hm_gh_state`.
 */
export const GITHUB_INSTALL_PATH = '/api/v1/github/install';

/** Endpoints de F4.6 · repo base propio (packages/shared/src/org-repo.ts). */
export function createGithubApi(client: ApiClient = apiClient) {
  return {
    /** `enabled: false` si la API no tiene configurada la App; `connection: null` si no hay. */
    connection(signal?: AbortSignal): Promise<GithubConnectionResponse> {
      return client.json('/github/connection', { schema: githubConnectionResponseSchema, signal });
    },
    /** Repos que ve la instalación (página 1..10 de hasta 50). */
    repos(page: number, signal?: AbortSignal): Promise<GithubRepoListResponse> {
      const query = new URLSearchParams({ page: String(page) }).toString();
      return client.json(`/github/repos?${query}`, {
        schema: githubRepoListResponseSchema,
        signal,
      });
    },
    /** Elige y valida el repo (también sirve para revalidar el mismo). */
    selectRepo(repoId: number): Promise<GithubConnection> {
      const body: SelectGithubRepoRequest = { repoId };
      return client.json('/github/connection/repo', {
        method: 'PUT',
        body,
        schema: githubConnectionSchema,
      });
    },
    /** Biblioteca de plantillas de la empresa (repos de su organización importados). */
    templates(signal?: AbortSignal): Promise<GithubTemplateListResponse> {
      return client.json('/github/templates', { schema: githubTemplateListResponseSchema, signal });
    },
    importTemplate(repoId: number): Promise<GithubTemplate> {
      return client.json('/github/templates', {
        method: 'POST',
        body: { repoId },
        schema: githubTemplateSchema,
      });
    },
    revalidateTemplate(id: string): Promise<GithubTemplate> {
      return client.json(`/github/templates/${encodeURIComponent(id)}/revalidate`, {
        method: 'POST',
        schema: githubTemplateSchema,
      });
    },
    removeTemplate(id: string): Promise<void> {
      return client.send(`/github/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    setHome(candidateRepoHome: CandidateRepoHome): Promise<GithubConnection> {
      const body: SetCandidateRepoHomeRequest = { candidateRepoHome };
      return client.json('/github/connection/home', {
        method: 'PUT',
        body,
        schema: githubConnectionSchema,
      });
    },
    /** 204: desconecta (la App sigue instalada en GitHub). */
    disconnect(): Promise<void> {
      return client.send('/github/connection', { method: 'DELETE' });
    },
  };
}

export type GithubApi = ReturnType<typeof createGithubApi>;
export const githubApi = createGithubApi();

/**
 * Error de una acción de la integración -> mensaje.
 * - disabled (503): la función no está configurada en el servidor.
 * - conflict (409): el estado cambió (p. ej. la conexión ya no está activa).
 * - forbidden (403): solo el OWNER puede cambiarla.
 * - not_found (404): ya no hay conexión o el repo no existe para la instalación.
 */
export type GithubErrorKind =
  | 'disabled'
  | 'conflict'
  | 'forbidden'
  | 'not_found'
  | 'bad_request'
  | 'rate_limited'
  | 'session'
  | 'network'
  | 'generic';

export function githubErrorKind(error: unknown): GithubErrorKind {
  if (!isApiError(error)) return 'generic';
  if (error.status === 503) return 'disabled';
  switch (error.code) {
    case 'conflict':
      return 'conflict';
    case 'forbidden':
      return 'forbidden';
    case 'not_found':
      return 'not_found';
    case 'bad_request':
      return 'bad_request';
    case 'rate_limited':
      return 'rate_limited';
    case 'unauthorized':
      return 'session';
    case 'network':
      return 'network';
    default:
      return 'generic';
  }
}
