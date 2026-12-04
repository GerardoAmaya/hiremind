import {
  isTerminalStatus,
  type Candidate,
  type HiringDecision,
  type InterviewStatus,
  type Job,
} from '@hiremind/shared';

export type Tone = 'neutral' | 'amber' | 'candidate' | 'pass' | 'fail';

/** Carriles de la franja de entrevistas: agrupan los 11 estados en 5 fases legibles. */
export const INTERVIEW_LANES = [
  { id: 'invited', statuses: ['INVITED'], tone: 'amber' },
  { id: 'consented', statuses: ['CONSENTED'], tone: 'candidate' },
  {
    id: 'inProgress',
    statuses: ['BEHAVIORAL', 'CHALLENGE', 'GRADING', 'DEFENSE', 'TECHNICAL', 'EVALUATING'],
    tone: 'candidate',
  },
  { id: 'completed', statuses: ['COMPLETED'], tone: 'pass' },
  { id: 'closed', statuses: ['EXPIRED', 'CANCELLED'], tone: 'neutral' },
] as const satisfies readonly {
  id: string;
  statuses: readonly InterviewStatus[];
  tone: Tone;
}[];

export type LaneId = (typeof INTERVIEW_LANES)[number]['id'];

export function laneOf(status: InterviewStatus): LaneId {
  const lane = INTERVIEW_LANES.find((l) =>
    (l.statuses as readonly InterviewStatus[]).includes(status),
  );
  return lane?.id ?? 'closed';
}

export function interviewTone(status: InterviewStatus): Tone {
  if (status === 'CANCELLED' || status === 'EXPIRED')
    return status === 'EXPIRED' ? 'fail' : 'neutral';
  if (status === 'COMPLETED') return 'pass';
  if (status === 'INVITED') return 'amber';
  return 'candidate';
}

/** Estados con actividad en curso: el chip late. */
export function isLiveStatus(status: InterviewStatus): boolean {
  return ['BEHAVIORAL', 'CHALLENGE', 'GRADING', 'DEFENSE', 'TECHNICAL', 'EVALUATING'].includes(
    status,
  );
}

/** Cancelar: cualquier estado no terminal (la máquina de estados permite -> CANCELLED). */
export function canCancel(status: InterviewStatus): boolean {
  return !isTerminalStatus(status);
}

/** Reenviar el link solo tiene sentido antes de empezar la ronda conductual. */
export function canResend(status: InterviewStatus): boolean {
  return status === 'INVITED' || status === 'CONSENTED';
}

/** Filtros de decisión del tablero de entrevistas, en orden de lectura. */
export const DECISION_FILTERS = ['all', 'PENDING', 'ADVANCED', 'REJECTED', 'HIRED'] as const;
export type DecisionFilter = (typeof DECISION_FILTERS)[number];

/** Valor de `?decision=` en lista blanca; cualquier otro cae en "todas". */
export function parseDecisionFilter(raw: string | string[] | undefined): DecisionFilter {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return DECISION_FILTERS.find((f) => f !== 'all' && f === value) ?? 'all';
}

export function decisionTone(decision: HiringDecision): Tone {
  if (decision === 'REJECTED') return 'fail';
  if (decision === 'HIRED') return 'pass';
  if (decision === 'ADVANCED') return 'candidate';
  return 'neutral';
}

export function jobTone(status: Job['status']): Tone {
  return status === 'OPEN' ? 'pass' : status === 'DRAFT' ? 'amber' : 'neutral';
}

export function profileTone(status: Candidate['profileStatus']): Tone {
  return status === 'READY' ? 'pass' : status === 'FAILED' ? 'fail' : 'amber';
}

/**
 * Enlace de prueba que la API devuelve fuera de producción. Solo se pinta si es una ruta propia
 * /i/... o una URL http(s) a /i/...: nunca javascript: ni otros esquemas.
 */
export function safeDevLink(raw: string | undefined): string | null {
  if (!raw) return null;
  if (/^\/i\/[A-Za-z0-9_-]+$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      /^\/i\/[A-Za-z0-9_-]+$/.test(url.pathname)
    ) {
      return url.toString();
    }
  } catch {
    // No es una URL: se descarta.
  }
  return null;
}
