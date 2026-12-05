import type { EvaluationMode } from '@hiremind/shared';

/**
 * Pasos del proceso de una vacante y su duración. Las claves apuntan a careers.process.steps.<clave>
 * (los textos, incluida la duración visible en `meta`, viven en los mensajes; un test comprueba que
 * estos minutos coinciden con ese texto). Sin React: lo usan el servidor y los tests.
 */
export type ProcessStepKey =
  'apply' | 'behavioral' | 'challenge' | 'defense' | 'technical' | 'decision' | 'either';

/** Pasos de cada modo, en orden. */
export const PROCESS_STEPS: Record<EvaluationMode, readonly ProcessStepKey[]> = {
  CHALLENGE: ['apply', 'behavioral', 'challenge', 'defense', 'decision'],
  TECHNICAL_INTERVIEW: ['apply', 'behavioral', 'technical', 'decision'],
};

/**
 * Recorrido común de la página de la empresa mientras la lista no dice el modo de cada vacante: el
 * tercer paso es "ejercicio práctico o entrevista técnica", según la vacante.
 */
export const PROCESS_TRACK_COMMON: readonly ProcessStepKey[] = [
  'apply',
  'behavioral',
  'either',
  'decision',
];

/** Minutos de cada paso (constantes de la plataforma; `meta` los dice en texto). */
export const PROCESS_MINUTES = {
  apply: 2,
  applyAccount: 1,
  behavioral: 20,
  challenge: 60,
  defense: 15,
  technical: 30,
  decision: 0,
} as const satisfies Record<Exclude<ProcessStepKey, 'either'> | 'applyAccount', number>;

/** Minutos totales de un modo (sin el "decide una persona", que no le toma tiempo al candidato). */
export function processMinutes(mode: EvaluationMode): number {
  return PROCESS_STEPS[mode].reduce(
    (sum, key) => sum + (key === 'either' ? 0 : PROCESS_MINUTES[key]),
    0,
  );
}

/** Rango del recorrido común: del modo más corto al más largo. */
export function processMinutesRange(): { readonly min: number; readonly max: number } {
  const totals = (Object.keys(PROCESS_STEPS) as EvaluationMode[]).map(processMinutes);
  return { min: Math.min(...totals), max: Math.max(...totals) };
}

/** "52 min", "1 h", "1 h 37 min": unidades cortas, iguales en es y en (sin traducir). */
export function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${String(minutes)} min`;
  return minutes === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(minutes)} min`;
}
