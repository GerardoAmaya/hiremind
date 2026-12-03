import { runnerResultSchema, type RunnerResult } from '@hiremind/shared';
import { signBody } from '@hiremind/shared/node';

/**
 * Entrega del resultado a la API: cuerpo JSON firmado con RUNNER_SHARED_SECRET, con reintentos
 * y backoff exponencial. La API responde 202 y es idempotente por runId.
 */

export const SIGNATURE_HEADER = 'x-hm-signature';

export interface PostResultOptions {
  attempts?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class CallbackError extends Error {
  constructor(reason: string) {
    super(`callback_failed: ${reason}`);
  }
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function isRetryable(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

export async function postResult(
  callbackUrl: string,
  result: RunnerResult,
  secret: string,
  options: PostResultOptions = {},
): Promise<void> {
  // El resultado se valida antes de salir: nunca mandamos algo que la API vaya a rechazar.
  const body = JSON.stringify(runnerResultSchema.parse(result));
  const attempts = options.attempts ?? 5;
  const baseDelay = options.baseDelayMs ?? 1000;
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  let lastReason = 'unknown';

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await doFetch(callbackUrl, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          // Se firma en cada intento: la firma lleva la hora y la API rechaza las viejas.
          [SIGNATURE_HEADER]: signBody(secret, body),
        },
        body,
        signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      });
      if (res.ok) return;
      lastReason = `status ${res.status}`;
      if (!isRetryable(res.status)) break;
    } catch {
      lastReason = 'network';
    }
    if (attempt < attempts) await sleep(baseDelay * 2 ** (attempt - 1));
  }
  throw new CallbackError(lastReason);
}
