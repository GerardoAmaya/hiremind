import {
  candidateDeliverableSchema,
  draftSavedResponseSchema,
  type CandidateDeliverable,
  type HrDeliverable,
  type HrDeliverableDraft,
  type ProductDeliverable,
  type ProductDeliverableDraft,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';
import { isApiError } from './errors';

/**
 * F4.5 · entregable del candidato (retos DELIVERABLE, plantillas PRODUCT y, desde F4.5b, HR). Cookie hm_cs sin refresh,
 * como el resto del área del candidato (ver packages/shared/src/roles.ts).
 */
export function createDeliverableApi(client: ApiClient = apiClient) {
  const opts = { refreshOnUnauthorized: false } as const;
  return {
    /** 404 si la entrevista no tiene reto DELIVERABLE (o aún no hay ronda). */
    current(signal?: AbortSignal): Promise<CandidateDeliverable> {
      return client.json('/candidate/deliverable', {
        ...opts,
        schema: candidateDeliverableSchema,
        signal,
      });
    },
    /** Arranca el reloj (idempotente). */
    start(): Promise<CandidateDeliverable> {
      return client.json('/candidate/deliverable/start', {
        ...opts,
        method: 'POST',
        schema: candidateDeliverableSchema,
      });
    },
    /** 409 si no inició, ya venció o ya se entregó. */
    /** F4.5b: el cuerpo se valida según la plantilla del reto (PRODUCT o HR). */
    saveDraft(draft: ProductDeliverableDraft | HrDeliverableDraft): Promise<{ savedAt: string }> {
      return client.json('/candidate/deliverable/draft', {
        ...opts,
        method: 'PUT',
        body: draft,
        schema: draftSavedResponseSchema,
      });
    },
    submit(deliverable: ProductDeliverable | HrDeliverable): Promise<CandidateDeliverable> {
      return client.json('/candidate/deliverable/submit', {
        ...opts,
        method: 'POST',
        body: deliverable,
        schema: candidateDeliverableSchema,
      });
    },
  };
}

export type DeliverableApi = ReturnType<typeof createDeliverableApi>;
export const deliverableApi = createDeliverableApi();

export type DeliverableErrorKind =
  | 'conflict'
  | 'not_found'
  | 'session'
  | 'invalid'
  | 'too_large'
  | 'rate_limited'
  | 'network'
  | 'generic';

export function deliverableErrorKind(error: unknown): DeliverableErrorKind {
  if (!isApiError(error)) return 'generic';
  if (error.status === 413) return 'too_large';
  if (error.status === 400 || error.status === 422) return 'invalid';
  switch (error.code) {
    case 'conflict':
      return 'conflict';
    case 'not_found':
      return 'not_found';
    case 'unauthorized':
    case 'forbidden':
      return 'session';
    case 'rate_limited':
      return 'rate_limited';
    case 'network':
      return 'network';
    default:
      return 'generic';
  }
}
