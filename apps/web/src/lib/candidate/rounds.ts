import {
  BEHAVIORAL_MAX_RECONNECTS,
  type BehavioralRoundSummary,
  type CandidateInterview,
} from '@hiremind/shared';

/** Ruta de la ronda conductual dentro del área del candidato. */
export const BEHAVIORAL_PATH = '/i/behavioral';

/**
 * Resumen de la ronda conductual. Si la respuesta no lo trae (canje y consentimiento devuelven el
 * candidateInterview de F2), se deduce del estado de la entrevista cuando es inequívoco.
 * null = hay que pedirlo a GET /candidate/interview (entrevista en BEHAVIORAL).
 */
export function behavioralSummaryOf(
  interview: CandidateInterview & { behavioral?: BehavioralRoundSummary | undefined },
): BehavioralRoundSummary | null {
  if (interview.behavioral) return interview.behavioral;
  switch (interview.status) {
    case 'INVITED':
    case 'CONSENTED':
      return { status: 'PENDING', reconnectsLeft: BEHAVIORAL_MAX_RECONNECTS };
    case 'BEHAVIORAL':
      return null;
    default:
      return { status: 'COMPLETED', reconnectsLeft: 0 };
  }
}

/** Qué ofrece la tarjeta de la ronda conductual en el inicio del candidato. */
export type BehavioralAction = 'start' | 'reconnect' | 'contact' | 'done';

export function behavioralAction(summary: BehavioralRoundSummary): BehavioralAction {
  switch (summary.status) {
    case 'PENDING':
      return 'start';
    case 'IN_PROGRESS':
      return summary.reconnectsLeft > 0 ? 'reconnect' : 'contact';
    case 'COMPLETED':
    case 'EVALUATING':
    case 'EVALUATED':
    case 'FAILED':
      return 'done';
  }
}

/** Se puede entrar a la sala (pre-check y conversación) solo si hay algo que empezar o retomar. */
export function canEnterRoom(summary: BehavioralRoundSummary): boolean {
  const action = behavioralAction(summary);
  return action === 'start' || action === 'reconnect';
}
