import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { BetaMessageStream } from '@anthropic-ai/sdk/lib/BetaMessageStream';
import { isAbortError, ProviderError } from './provider-error.js';
import type {
  AiTask,
  LlmCallOptions,
  LlmProvider,
  LlmUsage,
  StructuredRequest,
  StructuredResult,
} from './types.js';

/** Modelo por defecto (configurable con ANTHROPIC_MODEL). */
export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

// Sin streaming: 16k cabe holgado bajo el timeout HTTP del SDK y deja espacio al razonamiento.
const DEFAULT_MAX_TOKENS = 16_000;

/**
 * Modelos que aceptan `fallbacks: "default"` (beta server-side-fallback-2026-07-01): ante un
 * rechazo de los clasificadores de seguridad la API reintenta en otro modelo dentro de la misma
 * llamada. En otros modelos no se envía (darían 400).
 */
const SERVER_FALLBACK_MODELS = new Set([
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-sonnet-5-5',
]);

export type AnthropicEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AnthropicProviderOptions {
  /** Si falta, el SDK resuelve credenciales del entorno (ANTHROPIC_API_KEY). */
  readonly apiKey?: string | undefined;
  readonly model?: string | undefined;
  /**
   * Modelo distinto para algunas tareas (p. ej. uno más barato para generar retos, que escriben
   * decenas de miles de tokens). Lo que no esté aquí usa `model`.
   */
  readonly taskModels?: Partial<Record<AiTask, string>> | undefined;
  /** Extracción simple: `low` basta. En Opus 5.5 el default sería `medium`, así que se fija. */
  readonly effort?: AnthropicEffort | undefined;
  /** Desactiva el fallback del servidor ante rechazos (activo por defecto donde se admite). */
  readonly serverFallbacks?: boolean | undefined;
  /** Solo para tests: cliente ya construido. */
  readonly client?: Anthropic | undefined;
}

/** Traduce errores del SDK a errores normalizados (de más específico a más general). */
export function mapAnthropicError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof Anthropic.APIUserAbortError || isAbortError(error)) {
    return new ProviderError('timeout');
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError('timeout');
  if (error instanceof Anthropic.RateLimitError) return new ProviderError('rate_limited');
  // 402: sin saldo o tope de gasto de la organización alcanzado -> se trata como cuota agotada.
  if (error instanceof Anthropic.PaymentRequiredError) return new ProviderError('rate_limited');
  if (error instanceof Anthropic.APIConnectionError) return new ProviderError('unavailable');
  if (error instanceof Anthropic.APIError) return new ProviderError('unavailable');
  // AnthropicError sin status: `.parse()` no pudo validar la salida estructurada.
  if (error instanceof Anthropic.AnthropicError) return new ProviderError('invalid_output');
  return new ProviderError('unavailable');
}

export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic' as const;
  readonly model: string;
  private readonly client: Anthropic;
  private readonly effort: AnthropicEffort;
  private readonly serverFallbacks: boolean;
  private readonly taskModels: Partial<Record<AiTask, string>>;

  constructor(options: AnthropicProviderOptions = {}) {
    this.model = options.model ?? DEFAULT_ANTHROPIC_MODEL;
    this.effort = options.effort ?? 'low';
    this.taskModels = options.taskModels ?? {};
    this.serverFallbacks = options.serverFallbacks ?? true;
    this.client =
      options.client ??
      new Anthropic(options.apiKey === undefined ? {} : { apiKey: options.apiKey });
  }

  async generateStructured<T>(
    request: StructuredRequest<T>,
    options: LlmCallOptions = {},
  ): Promise<StructuredResult<T>> {
    const started = Date.now();
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (request.document) {
      // El PDF va antes del texto, como recomienda la documentación.
      content.push({
        type: 'document',
        source: {
          type: 'base64',
          media_type: request.document.mimeType,
          data: Buffer.from(request.document.data).toString('base64'),
        },
      });
    }
    content.push({ type: 'text', text: request.user });

    const model = this.taskModels[request.task] ?? this.model;
    let response;
    let stream: BetaMessageStream<T> | undefined;
    try {
      // Streaming siempre: el SDK rechaza peticiones sin streaming con max_tokens altos (p. ej. la
      // generación de retos) y así no hay timeouts HTTP largos. finalMessage() trae parsed_output.
      stream = this.client.beta.messages.stream(
        {
          model,
          // El razonamiento (siempre activo en Opus 5.5) consume max_tokens: nunca bajamos del default.
          max_tokens: Math.max(request.maxOutputTokens ?? 0, DEFAULT_MAX_TOKENS),
          // El system prompt es estático por versión: se cachea (prefijo estable).
          system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content }],
          output_config: {
            effort: request.reasoning ?? this.effort,
            format: betaZodOutputFormat(request.schema),
          },
          ...(this.serverFallbacks && SERVER_FALLBACK_MODELS.has(model)
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {}),
        },
        options.signal ? { signal: options.signal } : undefined,
      );
      response = await stream.finalMessage();
    } catch (error) {
      const mapped = mapAnthropicError(error);
      // Si el modelo alcanzó a generar (p. ej. salida truncada que no parsea), esos tokens se
      // cobran igual: se registran para que el tope de gasto no los pierda.
      const partial = stream?.currentMessage?.usage;
      if (partial && mapped.usage === null) {
        throw new ProviderError(mapped.kind, toUsage(partial));
      }
      throw mapped;
    }

    const usage = toUsage(response.usage);

    // `refusal` o `max_tokens` dejan parsed_output en null: salida inválida, se reintenta.
    if (response.stop_reason !== 'end_turn' || response.parsed_output === null) {
      throw new ProviderError('invalid_output', usage);
    }

    return {
      data: response.parsed_output,
      provider: this.id,
      model: response.model,
      usage,
      latencyMs: Date.now() - started,
      attempts: 1,
    };
  }
}

/** Conservador: los tokens de caché se suman como entrada completa (sobreestima el costo). */
function toUsage(u: {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}): LlmUsage {
  return {
    inputTokens:
      u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens,
  };
}
