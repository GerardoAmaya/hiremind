import {
  INTERNAL_SIGNATURE_HEADER,
  voiceCompleteRequestSchema,
  voiceRedeemRequestSchema,
  voiceRedeemResponseSchema,
  type VoiceCompleteRequest,
  type VoiceRedeemResponse,
} from '@hiremind/shared';
import { z } from 'zod';
import { signInternalRequest } from './signature.js';

/** El ticket es inválido, venció o ya se usó (401 de la API). */
export class InternalApiUnauthorizedError extends Error {
  constructor() {
    super('Voice ticket rejected');
    this.name = 'InternalApiUnauthorizedError';
  }
}

/** Cualquier otra falla al hablar con la API. Nunca lleva el cuerpo de la respuesta. */
export class InternalApiError extends Error {
  constructor(
    readonly kind: 'network' | 'status' | 'invalid_response',
    readonly status?: number,
  ) {
    super(`Internal API ${kind}${status === undefined ? '' : ` ${status}`}`);
    this.name = 'InternalApiError';
  }

  get retryable(): boolean {
    return this.kind === 'network' || (this.kind === 'status' && (this.status ?? 0) >= 500);
  }
}

/** Contrato del gateway con la API (interfaz: los tests usan un cliente falso). */
export interface InternalApiClient {
  redeem(ticket: string): Promise<VoiceRedeemResponse>;
  /** Idempotente en la API; reintenta ante red caída o 5xx. */
  complete(voiceSessionId: string, report: VoiceCompleteRequest): Promise<void>;
}

export interface HttpInternalApiClientOptions {
  readonly baseUrl: string;
  readonly secret: string;
  readonly timeoutMs?: number;
  /** Reintentos de `complete` (además del primer intento). */
  readonly completeRetries?: number;
  readonly backoffMs?: readonly number[];
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

const REDEEM_PATH = '/internal/v1/voice/redeem';
const completePath = (id: string) =>
  `/internal/v1/voice/sessions/${encodeURIComponent(id)}/complete`;
const uuidSchema = z.uuid();
const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Cliente HTTP firmado con HMAC. La URL base es fija (config), nunca viene del usuario. */
export class HttpInternalApiClient implements InternalApiClient {
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly backoffMs: readonly number[];
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: HttpInternalApiClientOptions) {
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.retries = options.completeRetries ?? 3;
    this.backoffMs = options.backoffMs ?? [500, 1_500, 4_000];
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
  }

  async redeem(ticket: string): Promise<VoiceRedeemResponse> {
    const body = JSON.stringify(voiceRedeemRequestSchema.parse({ ticket }));
    const res = await this.post(REDEEM_PATH, body);
    if (res.status === 401) throw new InternalApiUnauthorizedError();
    if (!res.ok) throw new InternalApiError('status', res.status);
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new InternalApiError('invalid_response');
    }
    const parsed = voiceRedeemResponseSchema.safeParse(json);
    if (!parsed.success) throw new InternalApiError('invalid_response');
    return parsed.data;
  }

  async complete(voiceSessionId: string, report: VoiceCompleteRequest): Promise<void> {
    const id = uuidSchema.parse(voiceSessionId);
    // Se valida antes de enviar: un reporte inválido es un bug nuestro, no se reintenta.
    const body = JSON.stringify(voiceCompleteRequestSchema.parse(report));
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.post(completePath(id), body);
        if (res.ok) return;
        throw new InternalApiError('status', res.status);
      } catch (error) {
        const retryable = error instanceof InternalApiError && error.retryable;
        if (!retryable || attempt >= this.retries) throw error;
        await this.sleep(this.backoffMs[Math.min(attempt, this.backoffMs.length - 1)] ?? 1_000);
      }
    }
  }

  private async post(path: string, body: string): Promise<Response> {
    const signature = signInternalRequest(this.options.secret, body, this.now() / 1000);
    try {
      const res = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [INTERNAL_SIGNATURE_HEADER]: signature },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return res;
    } catch {
      // Sin detalles: el error de fetch puede incluir la URL o el cuerpo.
      throw new InternalApiError('network');
    }
  }
}
