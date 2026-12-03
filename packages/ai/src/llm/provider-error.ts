import type { LlmUsage } from './types.js';

/**
 * Error normalizado que lanzan los proveedores. El servicio lo traduce a `AiError`.
 * El mensaje es siempre fijo: nunca se copia el texto del proveedor (puede traer PII del CV).
 */
export type ProviderErrorKind =
  /** 429 o cuota agotada: abre el cortacircuitos del proveedor. */
  | 'rate_limited'
  /** 5xx, red caída o petición rechazada por el proveedor. */
  | 'unavailable'
  /** Se venció el tiempo o se abortó la señal. */
  | 'timeout'
  /** Respuesta que no es JSON o no cumple el esquema (se reintenta). */
  | 'invalid_output';

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    /** Tokens consumidos aunque la salida sea inválida (cuentan para el costo). */
    readonly usage: LlmUsage | null = null,
  ) {
    super(`LLM provider error: ${kind}`);
    this.name = 'ProviderError';
  }
}

export const ZERO_USAGE: LlmUsage = { inputTokens: 0, outputTokens: 0 };

/** True si el error viene de abortar una señal (AbortController o DOMException). */
export function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error && (error.name === 'AbortError' || error.name === 'APIUserAbortError')
  );
}
