import { ProviderError, type ProviderErrorKind } from './provider-error.js';
import type {
  LlmCallOptions,
  LlmProvider,
  LlmProviderId,
  LlmUsage,
  StructuredRequest,
  StructuredResult,
} from './types.js';

/**
 * Paso del guion del proveedor falso:
 * - `data`: devuelve ese valor tal cual (puede no cumplir el esquema, para probar la validación).
 * - `error`: lanza un ProviderError de ese tipo (429, 5xx, JSON inválido...).
 * - `hang`: no responde hasta que se aborte la señal (simula timeout).
 */
export type FakeStep =
  | { readonly data: unknown; readonly usage?: LlmUsage }
  | { readonly error: ProviderErrorKind; readonly usage?: LlmUsage }
  | { readonly hang: true };

export interface FakeProviderOptions {
  readonly id?: LlmProviderId | undefined;
  readonly model?: string | undefined;
  /** Pasos en orden; el último se repite si se acaban. */
  readonly script: readonly FakeStep[];
}

const DEFAULT_USAGE: LlmUsage = { inputTokens: 100, outputTokens: 50 };

/** Proveedor determinista para tests: sin red, con respuestas guionadas. */
export class FakeProvider implements LlmProvider {
  readonly id: LlmProviderId;
  readonly model: string;
  /** Peticiones recibidas, para aserciones. */
  readonly calls: StructuredRequest<unknown>[] = [];
  private readonly script: readonly FakeStep[];

  constructor(options: FakeProviderOptions) {
    if (options.script.length === 0) throw new Error('FakeProvider needs at least one step');
    this.id = options.id ?? 'fake';
    this.model = options.model ?? 'fake-model';
    this.script = options.script;
  }

  async generateStructured<T>(
    request: StructuredRequest<T>,
    options: LlmCallOptions = {},
  ): Promise<StructuredResult<T>> {
    const index = Math.min(this.calls.length, this.script.length - 1);
    this.calls.push(request);
    // `index` siempre está en rango (script no vacío).
    const step = this.script[index] as FakeStep;

    if ('hang' in step) {
      return new Promise<never>((_resolve, reject) => {
        const signal = options.signal;
        if (!signal) return;
        if (signal.aborted) reject(new ProviderError('timeout'));
        signal.addEventListener(
          'abort',
          () => {
            reject(new ProviderError('timeout'));
          },
          { once: true },
        );
      });
    }
    if ('error' in step) throw new ProviderError(step.error, step.usage ?? DEFAULT_USAGE);
    return {
      // El falso no valida: el servicio es quien garantiza el esquema.
      data: step.data as T,
      provider: this.id,
      model: this.model,
      usage: step.usage ?? DEFAULT_USAGE,
      latencyMs: 1,
      attempts: 1,
    };
  }
}
