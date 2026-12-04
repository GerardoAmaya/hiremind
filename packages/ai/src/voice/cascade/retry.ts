import { isAbortError, ProviderError } from '../../llm/provider-error.js';

export interface BackoffOptions {
  /** Reintentos tras el primer intento (por defecto 2: tres intentos en total). */
  readonly retries?: number;
  /** Espera base; se duplica en cada reintento, con un poco de azar. */
  readonly baseMs?: number;
  /** Tope de cada espera (también acota un Retry-After largo). */
  readonly maxMs?: number;
  readonly signal?: AbortSignal;
  /** Inyectable en los tests. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random?: () => number;
  /** Veto extra (p. ej. un stream que ya emitió texto no se repite: duplicaría la respuesta). */
  readonly shouldRetry?: () => boolean;
}

/** Error de un 429 con la espera que sugiere el proveedor (Retry-After). */
export class RateLimitedError extends ProviderError {
  constructor(readonly retryAfterMs: number | undefined) {
    super('rate_limited');
  }
}

/**
 * Costos (plan): ante un 429 de Groq, reintento con espera y luego aviso. Reintenta solo
 * `rate_limited` y `unavailable` (5xx o red); el resto se propaga. Si se agotan los reintentos,
 * propaga el último error: quien llama lo convierte en un aviso controlado (cuota agotada).
 */
export async function withBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: BackoffOptions = {},
): Promise<T> {
  const retries = options.retries ?? 2;
  const base = options.baseMs ?? 500;
  const max = options.maxMs ?? 4_000;
  const sleep = options.sleep ?? abortableSleep;
  const random = options.random ?? Math.random;
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) throw error;
      const retryable =
        error instanceof ProviderError &&
        (error.kind === 'rate_limited' || error.kind === 'unavailable');
      if (!retryable || attempt >= retries || options.shouldRetry?.() === false) throw error;
      const suggested = error instanceof RateLimitedError ? error.retryAfterMs : undefined;
      const backoff = base * 2 ** attempt * (0.8 + random() * 0.4);
      await sleep(Math.min(max, Math.max(suggested ?? 0, backoff)), options.signal);
      attempt += 1;
    }
  }
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

/** Retry-After en segundos (o fecha HTTP) a milisegundos; undefined si no viene o no se entiende. */
export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}
