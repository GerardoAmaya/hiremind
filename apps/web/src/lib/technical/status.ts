import type { InterviewStatus, TechnicalInterviewCandidateStatus } from '@hiremind/shared';
import { recoveryDecision, type RecoveryDecision } from '../voice/room';

/** Ruta de la entrevista técnica dentro del área del candidato. */
export const TECHNICAL_PATH = '/i/technical';

/**
 * Qué puede hacer el candidato con su entrevista técnica:
 * - start / reconnect: entrar a la sala (lista, o ronda cortada con reconexiones).
 * - contact: se cortó y no quedan reconexiones.
 * - done: la ronda terminó.
 * - locked: la ronda conductual todavía no termina.
 */
export type TechnicalAction = 'start' | 'reconnect' | 'contact' | 'done' | 'locked';

export function technicalAction(status: TechnicalInterviewCandidateStatus): TechnicalAction {
  switch (status.state) {
    case 'NOT_READY':
      return 'locked';
    case 'READY':
      return 'start';
    case 'IN_PROGRESS':
      return status.reconnectsLeft > 0 ? 'reconnect' : 'contact';
    case 'COMPLETED':
      return 'done';
  }
}

/** Se puede abrir la sala (prueba de equipo y llamada). */
export function canEnterTechnical(action: TechnicalAction): boolean {
  return action === 'start' || action === 'reconnect';
}

/**
 * Paso técnico en el inicio sin pedir su estado. Solo hace falta GET /candidate/technical-interview
 * cuando la conductual ya terminó (sigue en BEHAVIORAL) o en TECHNICAL. null = hay que pedirlo.
 */
export function technicalActionFromInterview(
  status: InterviewStatus,
  behavioralDone: boolean,
): TechnicalAction | null {
  switch (status) {
    case 'BEHAVIORAL':
      return behavioralDone ? null : 'locked';
    case 'TECHNICAL':
      return null;
    case 'EVALUATING':
    case 'COMPLETED':
      return 'done';
    default:
      return 'locked';
  }
}

/** Tras un corte: ¿reconectar, ya cerró o escribir a la empresa? (misma regla que la conductual). */
export function technicalRecovery(status: TechnicalInterviewCandidateStatus): RecoveryDecision {
  if (status.state === 'COMPLETED') return 'finished';
  if (status.roundStatus === null) return 'reconnect';
  return recoveryDecision({ status: status.roundStatus, reconnectsLeft: status.reconnectsLeft });
}
