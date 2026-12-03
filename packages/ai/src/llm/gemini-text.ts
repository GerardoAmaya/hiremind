import { ApiError, GoogleGenAI, type Part } from '@google/genai';
import { z } from 'zod';
import { isAbortError, ProviderError } from './provider-error.js';
import type {
  LlmCallOptions,
  LlmProvider,
  LlmUsage,
  StructuredRequest,
  StructuredResult,
} from './types.js';

/** Modelo Flash de texto con capa gratuita. Configurable con GEMINI_TEXT_MODEL. */
// Flash Lite: límites gratuitos más holgados y disponible cuando Flash está saturado (503).
export const DEFAULT_GEMINI_TEXT_MODEL = 'gemini-flash-lite-latest';

const DEFAULT_MAX_OUTPUT_TOKENS = 8192;

/** Subconjunto del cliente que usamos; permite inyectar un doble en los tests. */
export type GeminiModelsClient = Pick<GoogleGenAI, 'models'>;

export interface GeminiTextProviderOptions {
  readonly apiKey: string;
  readonly model?: string | undefined;
  /** Solo para tests: cliente ya construido. */
  readonly client?: GeminiModelsClient | undefined;
}

/** Convierte el esquema Zod en JSON Schema para `responseJsonSchema` (sin la clave `$schema`). */
export function toGeminiJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const jsonSchema: Record<string, unknown> = { ...z.toJSONSchema(schema, { io: 'output' }) };
  delete jsonSchema.$schema;
  return jsonSchema;
}

/** Traduce errores del SDK de Gemini a errores normalizados, sin copiar su mensaje. */
export function mapGeminiError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (isAbortError(error)) return new ProviderError('timeout');
  if (error instanceof ApiError) {
    if (error.status === 429) return new ProviderError('rate_limited');
    if (error.status === 408 || error.status === 504) return new ProviderError('timeout');
    return new ProviderError('unavailable');
  }
  // Fallo de red (fetch lanza TypeError) u otro error inesperado.
  return new ProviderError('unavailable');
}

export class GeminiTextProvider implements LlmProvider {
  readonly id = 'gemini' as const;
  readonly model: string;
  private readonly client: GeminiModelsClient;

  constructor(options: GeminiTextProviderOptions) {
    this.model = options.model ?? DEFAULT_GEMINI_TEXT_MODEL;
    // Igual que en Live, fijamos v1beta: ahí viven `responseJsonSchema` y los modelos preview.
    this.client =
      options.client ??
      new GoogleGenAI({ apiKey: options.apiKey, httpOptions: { apiVersion: 'v1beta' } });
  }

  async generateStructured<T>(
    request: StructuredRequest<T>,
    options: LlmCallOptions = {},
  ): Promise<StructuredResult<T>> {
    const started = Date.now();
    const parts: Part[] = [];
    if (request.document) {
      parts.push({
        inlineData: {
          mimeType: request.document.mimeType,
          data: Buffer.from(request.document.data).toString('base64'),
        },
      });
    }
    parts.push({ text: request.user });

    let text: string | undefined;
    let usage: LlmUsage;
    try {
      const response = await this.client.models.generateContent({
        model: this.model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction: request.system,
          responseMimeType: 'application/json',
          responseJsonSchema: toGeminiJsonSchema(request.schema),
          maxOutputTokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          temperature: 0.2,
          ...(options.signal ? { abortSignal: options.signal } : {}),
        },
      });
      const meta = response.usageMetadata;
      usage = {
        inputTokens: meta?.promptTokenCount ?? 0,
        // Los tokens de razonamiento se facturan como salida.
        outputTokens: (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0),
      };
      text = response.text;
    } catch (error) {
      throw mapGeminiError(error);
    }

    const data = parseJson(text, request.schema, usage);
    return {
      data,
      provider: this.id,
      model: this.model,
      usage,
      latencyMs: Date.now() - started,
      attempts: 1,
    };
  }
}

/** JSON.parse + Zod; cualquier fallo es `invalid_output` (el servicio reintenta). */
export function parseJson<T>(text: string | undefined, schema: z.ZodType<T>, usage: LlmUsage): T {
  if (!text) throw new ProviderError('invalid_output', usage);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProviderError('invalid_output', usage);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ProviderError('invalid_output', usage);
  return parsed.data;
}
