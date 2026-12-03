import type { LlmProviderId, LlmUsage } from './types.js';

/** Precio por millón de tokens, en USD. */
export interface ModelPrice {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
}

/**
 * Precios de Claude (API de primera parte). Tomados de la tabla de modelos de la skill
 * claude-api (caché del 2026-11-03). DEBEN revisarse contra https://www.anthropic.com/pricing
 * antes de cambiar el tope mensual: si Anthropic cambia precios, actualiza esta tabla.
 */
export const ANTHROPIC_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-fable-5-2': { inputPerMTok: 8, outputPerMTok: 40 },
  'claude-fable-5-1': { inputPerMTok: 10, outputPerMTok: 50 },
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20 },
  'claude-opus-5': { inputPerMTok: 5, outputPerMTok: 25 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'claude-sonnet-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
};

/**
 * Modelo de Claude desconocido: se usa el precio más alto de la tabla para que el tope
 * se alcance antes y nunca después (error del lado seguro).
 */
const UNKNOWN_ANTHROPIC_PRICE: ModelPrice = Object.values(ANTHROPIC_PRICES).reduce(
  (max, price) => (price.outputPerMTok > max.outputPerMTok ? price : max),
  { inputPerMTok: 0, outputPerMTok: 0 },
);

const FREE: ModelPrice = { inputPerMTok: 0, outputPerMTok: 0 };

export function priceFor(provider: LlmProviderId, model: string): ModelPrice {
  // Gemini se usa solo en la capa gratuita (sin facturación activa): costo 0.
  if (provider === 'gemini' || provider === 'fake') return FREE;
  return ANTHROPIC_PRICES[model] ?? UNKNOWN_ANTHROPIC_PRICE;
}

/** Costo estimado de una llamada, en USD (redondeado a 6 decimales). */
export function estimateCostUsd(provider: LlmProviderId, model: string, usage: LlmUsage): number {
  const price = priceFor(provider, model);
  const cost =
    (usage.inputTokens * price.inputPerMTok + usage.outputTokens * price.outputPerMTok) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
