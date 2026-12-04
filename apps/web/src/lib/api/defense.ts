import {
  defenseBankViewSchema,
  defenseCandidateStatusSchema,
  defenseRoundDetailSchema,
  defenseSnapshotSchema,
  signedUrlSchema,
  voiceTicketResponseSchema,
  type DefenseBankView,
  type DefenseCandidateStatus,
  type DefenseRoundDetail,
  type DefenseSnapshot,
  type SignedUrl,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

const seg = encodeURIComponent;

/** Endpoints de F6 · defensa por voz (packages/shared/src/defense.ts). */
export function createDefenseApi(client: ApiClient = apiClient) {
  const base = (orgId: string, interviewId: string) =>
    `/orgs/${seg(orgId)}/interviews/${seg(interviewId)}/defense`;
  return {
    // ----- Candidato (cookie hm_cs; un 401 es definitivo) -----

    /** Estado de la defensa (nunca el banco). */
    status(signal?: AbortSignal): Promise<DefenseCandidateStatus> {
      return client.json('/candidate/defense', {
        schema: defenseCandidateStatusSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    /** Ticket de voz de la defensa (409 si no está lista o ya cerró; 429 sin minutos). */
    ticket(): Promise<VoiceTicketResponse> {
      return client.json('/candidate/rounds/defense/ticket', {
        method: 'POST',
        schema: voiceTicketResponseSchema,
        refreshOnUnauthorized: false,
      });
    },
    /** Archivos o secciones que ve el editor; solo con la sesión de voz ACTIVE (si no, 409). */
    snapshot(signal?: AbortSignal): Promise<DefenseSnapshot> {
      return client.json('/candidate/defense/snapshot', {
        schema: defenseSnapshotSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },

    // ----- Reclutador (cookie hm_at) -----

    /** Banco de preguntas (404 si todavía no existe). */
    bank(orgId: string, interviewId: string, signal?: AbortSignal): Promise<DefenseBankView> {
      return client.json(`${base(orgId, interviewId)}/bank`, {
        schema: defenseBankViewSchema,
        signal,
      });
    },
    /** Regenera el banco (202); 409 si la sesión ya empezó. */
    regenerateBank(orgId: string, interviewId: string): Promise<DefenseBankView> {
      return client.json(`${base(orgId, interviewId)}/bank/regenerate`, {
        method: 'POST',
        schema: defenseBankViewSchema,
      });
    },
    /** Ronda: sesiones, transcripción, línea de tiempo de resaltados y evaluación (404 si no hay). */
    detail(orgId: string, interviewId: string, signal?: AbortSignal): Promise<DefenseRoundDetail> {
      return client.json(base(orgId, interviewId), { schema: defenseRoundDetailSchema, signal });
    },
    /** URL firmada de la grabación (expira en 5 min). */
    recording(orgId: string, interviewId: string): Promise<SignedUrl> {
      return client.json(`${base(orgId, interviewId)}/recording`, { schema: signedUrlSchema });
    },
  };
}

export type DefenseApi = ReturnType<typeof createDefenseApi>;
export const defenseApi = createDefenseApi();
