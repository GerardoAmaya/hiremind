import type { DefenseCandidateStatus, InterviewStatus } from '@hiremind/shared';
import { recoveryDecision, type RecoveryDecision } from '../voice/room';

/** Ruta de la defensa dentro del área del candidato. */
export const DEFENSE_PATH = '/i/defense';

/**
 * Qué puede hacer el candidato con su defensa:
 * - start / reconnect: entrar a la sala (banco listo, o ronda cortada con reconexiones).
 * - preparing: se está armando el banco de preguntas.
 * - unavailable: no se pudo preparar; la empresa lo resolverá.
 * - contact: se cortó y no quedan reconexiones.
 * - done: la ronda terminó.
 * - locked: la entrevista todavía no llega a la defensa.
 */
export type DefenseAction =
  'start' | 'reconnect' | 'preparing' | 'unavailable' | 'contact' | 'done' | 'locked';

export function defenseAction(status: DefenseCandidateStatus): DefenseAction {
  switch (status.state) {
    case 'NOT_READY':
      return 'locked';
    case 'PREPARING':
      return 'preparing';
    case 'READY':
      return 'start';
    case 'IN_PROGRESS':
      return status.reconnectsLeft > 0 ? 'reconnect' : 'contact';
    case 'COMPLETED':
      return 'done';
    case 'UNAVAILABLE':
      return 'unavailable';
  }
}

/** Se puede abrir la sala (prueba de equipo y llamada). */
export function canEnterDefense(action: DefenseAction): boolean {
  return action === 'start' || action === 'reconnect';
}

/**
 * Paso de la defensa en el inicio sin pedir su estado: solo en DEFENSE hace falta GET
 * /candidate/defense. null = hay que pedirlo.
 */
export function defenseActionFromInterview(status: InterviewStatus): DefenseAction | null {
  switch (status) {
    case 'DEFENSE':
      return null;
    case 'EVALUATING':
    case 'COMPLETED':
      return 'done';
    default:
      return 'locked';
  }
}

/** Tras un corte: ¿reconectar, ya cerró o escribir a la empresa? (misma regla que la conductual). */
export function defenseRecovery(status: DefenseCandidateStatus): RecoveryDecision {
  if (status.state === 'COMPLETED') return 'finished';
  if (status.roundStatus === null) return 'reconnect';
  return recoveryDecision({ status: status.roundStatus, reconnectsLeft: status.reconnectsLeft });
}
