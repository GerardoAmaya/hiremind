import {
  consentRequestSchema,
  isTerminalStatus,
  type CandidateInterview,
  type ConsentRequest,
} from '@hiremind/shared';

/**
 * Versión del texto de consentimiento que se muestra (messages: candidate.consent.*). Si cambia el
 * texto, cambia la versión: la API guarda cuál aceptó cada candidato.
 */
export const CONSENT_VERSION = '2026-12-v1';

export type CandidateView =
  | 'welcome'
  | 'consent'
  | 'home' // consentido: lista de rondas con la conductual accionable
  | 'closed'; // COMPLETED, EXPIRED, CANCELLED

/** Pantalla inicial según el estado que devuelve la API (p. ej. al recargar /i). */
export function initialView(interview: CandidateInterview): CandidateView {
  if (isTerminalStatus(interview.status)) return 'closed';
  if (interview.status === 'INVITED') return interview.consentRequired ? 'welcome' : 'home';
  return 'home';
}

/** Desde la bienvenida: solo se pasa a consentimiento si sigue pendiente. */
export function nextFromWelcome(interview: CandidateInterview): CandidateView {
  return interview.status === 'INVITED' && interview.consentRequired
    ? 'consent'
    : initialView(interview);
}

/** Cuerpo de POST /candidate/consent: solo con la casilla marcada (validado con el contrato). */
export function buildConsent(accepted: boolean): ConsentRequest | null {
  const parsed = consentRequestSchema.safeParse({ accepted, consentVersion: CONSENT_VERSION });
  return parsed.success ? parsed.data : null;
}
