import { DEFAULT_ROUND_WEIGHTS, roundWeightsSchema, type RoundWeights } from '@hiremind/shared';

export const ROUND_KEYS = ['behavioral', 'tests', 'review', 'defense'] as const;
export type RoundKey = (typeof ROUND_KEYS)[number];

export function sumWeights(weights: RoundWeights): number {
  return ROUND_KEYS.reduce((sum, key) => sum + weights[key], 0);
}

export type WeightsCheck =
  | { readonly ok: true; readonly total: 100 }
  | { readonly ok: false; readonly total: number; readonly reason: 'under' | 'over' | 'invalid' };

/** Validación inmediata del paso 2 con el mismo esquema del contrato (enteros 0..100, suma 100). */
export function checkWeights(weights: RoundWeights): WeightsCheck {
  const total = sumWeights(weights);
  if (roundWeightsSchema.safeParse(weights).success) return { ok: true, total: 100 };
  const invalid = ROUND_KEYS.some((key) => {
    const value = weights[key];
    return !Number.isInteger(value) || value < 0 || value > 100;
  });
  if (invalid) return { ok: false, total, reason: 'invalid' };
  return { ok: false, total, reason: total < 100 ? 'under' : 'over' };
}

/** Convierte lo tecleado en un peso: vacío o basura = 0, recorta a 0..100 y redondea. */
export function parseWeight(raw: string): number {
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** Cambia un peso dejando los demás como están (la persona decide; solo avisamos). */
export function setWeight(weights: RoundWeights, key: RoundKey, value: number): RoundWeights {
  return { ...weights, [key]: Math.min(100, Math.max(0, Math.round(value))) };
}

/**
 * Ajuste automático: deja `key` fijo y pone la diferencia en el último peso que no sea `key`,
 * siempre que quepa (0..100). Devuelve null si no hay forma de cuadrar sin tocar más pesos.
 */
export function balanceWeights(weights: RoundWeights, key: RoundKey): RoundWeights | null {
  const target = [...ROUND_KEYS].reverse().find((k) => k !== key);
  if (!target) return null;
  const others = ROUND_KEYS.filter((k) => k !== target).reduce((sum, k) => sum + weights[k], 0);
  const value = 100 - others;
  if (value < 0 || value > 100) return null;
  return { ...weights, [target]: value };
}

export const DEFAULT_WEIGHTS: RoundWeights = DEFAULT_ROUND_WEIGHTS;
