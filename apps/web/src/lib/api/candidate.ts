import {
  candidateInterviewSchema,
  type CandidateInterview,
  type ConsentRequest,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

/**
 * Área del candidato (sin cuenta). La sesión es la cookie hm_cs (httpOnly, Path=/api/v1/candidate):
 * no hay refresh, un 401 significa link inválido o vencido y es definitivo.
 */
export function createCandidateApi(client: ApiClient = apiClient) {
  return {
    /** Canjea el token del magic link por la cookie de sesión del candidato. */
    exchange(token: string, signal?: AbortSignal): Promise<CandidateInterview> {
      return client.json('/candidate/sessions', {
        body: { token },
        schema: candidateInterviewSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    current(signal?: AbortSignal): Promise<CandidateInterview> {
      return client.json('/candidate/interview', {
        schema: candidateInterviewSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    consent(body: ConsentRequest): Promise<CandidateInterview> {
      return client.json('/candidate/consent', {
        body,
        schema: candidateInterviewSchema,
        refreshOnUnauthorized: false,
      });
    },
  };
}

export type CandidateApi = ReturnType<typeof createCandidateApi>;
export const candidateApi = createCandidateApi();
