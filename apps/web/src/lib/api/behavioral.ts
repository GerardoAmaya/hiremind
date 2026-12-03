import {
  behavioralRoundDetailSchema,
  signedUrlSchema,
  voiceTicketResponseSchema,
  type BehavioralRoundDetail,
  type SignedUrl,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';
import { isApiError } from './errors';

const seg = encodeURIComponent;

/** Endpoints de F3 · ronda conductual (packages/shared/src/behavioral.ts). */
export function createBehavioralApi(client: ApiClient = apiClient) {
  const round = (orgId: string, interviewId: string) =>
    `/orgs/${seg(orgId)}/interviews/${seg(interviewId)}/behavioral`;
  return {
    /** Candidato (cookie hm_cs): ticket de voz de 60 s y un solo uso. */
    ticket(): Promise<VoiceTicketResponse> {
      return client.json('/candidate/rounds/behavioral/ticket', {
        method: 'POST',
        schema: voiceTicketResponseSchema,
        refreshOnUnauthorized: false,
      });
    },

    /** Reclutador: detalle de la ronda (404 si todavía no existe). */
    detail(
      orgId: string,
      interviewId: string,
      signal?: AbortSignal,
    ): Promise<BehavioralRoundDetail> {
      return client.json(round(orgId, interviewId), {
        schema: behavioralRoundDetailSchema,
        signal,
      });
    },
    /** URL firmada de la grabación (expira en 5 min). */
    recording(orgId: string, interviewId: string): Promise<SignedUrl> {
      return client.json(`${round(orgId, interviewId)}/recording`, { schema: signedUrlSchema });
    },
    /** Solo OWNER: reencola la evaluación (202). */
    evaluate(orgId: string, interviewId: string): Promise<void> {
      return client.send(`${round(orgId, interviewId)}/evaluate`, { method: 'POST' });
    },
  };
}

export type BehavioralApi = ReturnType<typeof createBehavioralApi>;
export const behavioralApi = createBehavioralApi();

/**
 * Error al pedir el ticket -> mensaje para el candidato.
 * - conflict (409): la ronda ya no admite sesiones (cerrada o sin reconexiones).
 * - quota (429 quota_exceeded): la empresa agotó sus minutos de voz del día.
 * - rate_limited (429): demasiados intentos seguidos.
 * - session (401): el link venció o se reemplazó.
 */
export type TicketErrorKind =
  'conflict' | 'quota' | 'rate_limited' | 'session' | 'network' | 'generic';

export function ticketErrorKind(error: unknown): TicketErrorKind {
  if (!isApiError(error)) return 'generic';
  switch (error.code) {
    case 'conflict':
      return 'conflict';
    case 'quota_exceeded':
      return 'quota';
    case 'rate_limited':
      return 'rate_limited';
    case 'unauthorized':
    case 'forbidden':
      return 'session';
    case 'network':
      return 'network';
    default:
      return 'generic';
  }
}
