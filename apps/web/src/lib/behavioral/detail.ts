import {
  behavioralScore,
  type BehavioralEvaluation,
  type BehavioralRoundDetail,
  type RoundStatus,
  type SessionResponse,
  type SignedUrl,
  type TechnicalSignal,
} from '@hiremind/shared';
import type { Tone } from '../hiring/status';

/** Mientras la ronda avanza (en curso, cerrada sin evaluar, evaluando) el detalle se vuelve a pedir. */
export function shouldPoll(status: RoundStatus): boolean {
  return status === 'IN_PROGRESS' || status === 'COMPLETED' || status === 'EVALUATING';
}

/**
 * Espera antes del siguiente sondeo: 3 s, 4.8 s, 7.7 s... hasta 30 s. En curso (la conversación
 * dura hasta 20 min) se arranca más lento: no hay nada que mostrar hasta que cierre.
 */
export function nextPollDelay(attempt: number, status: RoundStatus): number {
  const base = status === 'IN_PROGRESS' ? 10_000 : 3_000;
  return Math.min(30_000, Math.round(base * 1.6 ** Math.max(0, attempt)));
}

export function roundTone(status: RoundStatus): Tone {
  switch (status) {
    case 'PENDING':
      return 'neutral';
    case 'IN_PROGRESS':
      return 'candidate';
    case 'COMPLETED':
    case 'EVALUATING':
      return 'amber';
    case 'EVALUATED':
      return 'pass';
    case 'FAILED':
      return 'fail';
  }
}

export function isLiveRound(status: RoundStatus): boolean {
  return status === 'IN_PROGRESS' || status === 'EVALUATING';
}

type Recommendation = BehavioralEvaluation['recommendation'];

export function recommendationTone(recommendation: Recommendation): Tone {
  switch (recommendation) {
    case 'strong_yes':
    case 'yes':
      return 'pass';
    case 'mixed':
      return 'amber';
    case 'no':
      return 'fail';
  }
}

/** Tono de la señal técnica (bloque aparte del puntaje conductual). */
export function technicalSignalTone(signal: TechnicalSignal): Tone {
  switch (signal) {
    case 'STRONG':
      return 'pass';
    case 'ADEQUATE':
      return 'amber';
    case 'WEAK':
      return 'fail';
    case 'NOT_ASSESSED':
      return 'neutral';
  }
}

/** Puntaje que se muestra: el guardado por la API y, si falta, el calculado con la misma fórmula. */
export function displayScore(detail: BehavioralRoundDetail): number | null {
  if (detail.score !== null) return Math.round(detail.score);
  return detail.evaluation ? behavioralScore(detail.evaluation.result) : null;
}

/**
 * Promedio de las competencias con evidencia, en la escala 1-5 de la rúbrica. El puntaje 0-100
 * estira esa escala (un 3 de 5 vale 50), así que se muestra al lado para leerlo sin malentendidos.
 */
export function competencyAverage(
  evaluation: BehavioralRoundDetail['evaluation'],
): { average: number; scored: number; total: number } | null {
  if (!evaluation) return null;
  const competencies = evaluation.result.competencies;
  const scores = competencies.map((c) => c.score).filter((s): s is number => s !== null);
  if (scores.length === 0) return null;
  const average = scores.reduce((a, b) => a + b, 0) / scores.length;
  return { average, scored: scores.length, total: competencies.length };
}

export function scoreTone(score: number | null): 'pass' | 'amber' | 'fail' | 'muted' {
  if (score === null) return 'muted';
  if (score >= 70) return 'pass';
  if (score >= 45) return 'amber';
  return 'fail';
}

/** Barra 1-5 de una competencia: valor [0, 1] para el medidor; null = sin evidencia. */
export function competencyMeter(score: number | null): number | null {
  return score === null ? null : score / 5;
}

/** Qué partes STAR tienen contenido (para el medidor de completitud y las marcas S/T/A/R). */
export function starParts(story: BehavioralEvaluation['stories'][number]) {
  return (['situation', 'task', 'action', 'result'] as const).map((key) => ({
    key,
    text: story[key].trim(),
    present: story[key].trim().length > 0,
  }));
}

/** OWNER puede reencolar si la evaluación falló o si la ronda está cerrada y no hay evaluación. */
export function canReevaluate(
  role: SessionResponse['role'],
  detail: BehavioralRoundDetail,
): boolean {
  if (role !== 'OWNER') return false;
  if (detail.status === 'FAILED') return true;
  return (
    (detail.status === 'COMPLETED' || detail.status === 'EVALUATED') && detail.evaluation === null
  );
}

/** La URL firmada sirve si le queda al menos `marginMs` (por defecto 20 s) antes de vencer. */
export function isSignedUrlFresh(
  signed: SignedUrl | null,
  now: number = Date.now(),
  marginMs = 20_000,
): signed is SignedUrl {
  if (!signed) return false;
  const expires = Date.parse(signed.expiresAt);
  return Number.isFinite(expires) && expires - now > marginMs;
}

/** Duración en ms -> "12:04" (o "1:02:03" si pasa de una hora). */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}
