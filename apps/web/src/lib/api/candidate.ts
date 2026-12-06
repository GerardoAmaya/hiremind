import { z } from 'zod';
import {
  behavioralRoundSummarySchema,
  candidateChallengeStatusSchema,
  candidateInterviewSchema,
  challengeTemplateKeySchema,
  challengeTypeSchema,
  type BehavioralRoundSummary,
  type CandidateChallengeSummary,
  type CandidateInterview,
  type ChallengeTemplateKey,
  type ChallengeType,
  type ConsentRequest,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

/**
 * F3: GET /candidate/interview agrega `behavioral` (resumen de la ronda). El canje y el
 * consentimiento devuelven el candidateInterview de F2, así que aquí el campo es opcional y la UI
 * lo deduce o lo vuelve a pedir (ver behavioralSummaryOf).
 */
/**
 * Supuesto F4.5: el resumen del reto en GET /candidate/interview trae `challengeType` y `template`
 * para saber si el reto es de código (/i/challenge) o un entregable (/i/deliverable). Todo es
 * opcional y tolerante: si falta o no se reconoce, el inicio cae a /i/challenge como en F4.
 * `status` (READY, IN_PROGRESS...) le dice al inicio si el reto ya se puede empezar: sin él, la
 * fila del reto se queda en "Próximamente" hasta que la entrevista pase a CHALLENGE.
 */
const challengeHintSchema = z
  .object({
    status: candidateChallengeStatusSchema.optional().catch(undefined),
    challengeType: challengeTypeSchema.optional().catch(undefined),
    template: challengeTemplateKeySchema.optional().catch(undefined),
  })
  .nullable()
  .optional()
  .catch(undefined);
export interface ChallengeHint {
  status?: CandidateChallengeSummary['status'] | undefined;
  challengeType?: ChallengeType | undefined;
  template?: ChallengeTemplateKey | undefined;
}

export const candidateHomeSchema = candidateInterviewSchema.extend({
  behavioral: behavioralRoundSummarySchema.optional(),
  challenge: challengeHintSchema,
});
export type CandidateHome = CandidateInterview & {
  behavioral?: BehavioralRoundSummary;
  challenge?: ChallengeHint | null | undefined;
};

/**
 * Área del candidato (sin cuenta). La sesión es la cookie hm_cs (httpOnly, Path=/api/v1/candidate):
 * no hay refresh, un 401 significa link inválido o vencido y es definitivo.
 */
export function createCandidateApi(client: ApiClient = apiClient) {
  return {
    /** Canjea el token del magic link por la cookie de sesión del candidato. */
    exchange(token: string, signal?: AbortSignal): Promise<CandidateHome> {
      return client.json('/candidate/sessions', {
        body: { token },
        schema: candidateHomeSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    current(signal?: AbortSignal): Promise<CandidateHome> {
      return client.json('/candidate/interview', {
        schema: candidateHomeSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    consent(body: ConsentRequest): Promise<CandidateHome> {
      return client.json('/candidate/consent', {
        body,
        schema: candidateHomeSchema,
        refreshOnUnauthorized: false,
      });
    },
  };
}

export type CandidateApi = ReturnType<typeof createCandidateApi>;
export const candidateApi = createCandidateApi();
