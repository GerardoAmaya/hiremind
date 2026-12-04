import {
  signedUrlSchema,
  technicalInterviewCandidateStatusSchema,
  technicalRoundDetailSchema,
  voiceTicketResponseSchema,
  type SignedUrl,
  type TechnicalInterviewCandidateStatus,
  type TechnicalRoundDetail,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

const seg = encodeURIComponent;

/** Endpoints de la entrevista técnica por voz (modo TECHNICAL_INTERVIEW, technical-interview.ts). */
export function createTechnicalApi(client: ApiClient = apiClient) {
  const base = (orgId: string, interviewId: string) =>
    `/orgs/${seg(orgId)}/interviews/${seg(interviewId)}/technical`;
  return {
    // ----- Candidato (cookie hm_cs; un 401 es definitivo) -----

    /** Estado de la entrevista técnica (nunca las preguntas). */
    status(signal?: AbortSignal): Promise<TechnicalInterviewCandidateStatus> {
      return client.json('/candidate/technical-interview', {
        schema: technicalInterviewCandidateStatusSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    /** Ticket de voz (409 si todavía no toca o ya cerró; 429 sin minutos). */
    ticket(): Promise<VoiceTicketResponse> {
      return client.json('/candidate/rounds/technical/ticket', {
        method: 'POST',
        schema: voiceTicketResponseSchema,
        refreshOnUnauthorized: false,
      });
    },

    // ----- Reclutador (cookie hm_at) -----

    /** Ronda: transcripción, preguntas congeladas y evaluación por pregunta (404 si no existe). */
    detail(
      orgId: string,
      interviewId: string,
      signal?: AbortSignal,
    ): Promise<TechnicalRoundDetail> {
      return client.json(base(orgId, interviewId), { schema: technicalRoundDetailSchema, signal });
    },
    /** URL firmada de la grabación (expira en 5 min). */
    recording(orgId: string, interviewId: string): Promise<SignedUrl> {
      return client.json(`${base(orgId, interviewId)}/recording`, { schema: signedUrlSchema });
    },
  };
}

export type TechnicalApi = ReturnType<typeof createTechnicalApi>;
export const technicalApi = createTechnicalApi();
