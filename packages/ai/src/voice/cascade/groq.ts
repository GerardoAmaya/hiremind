import { VOICE_INPUT_SAMPLE_RATE, type Language } from '@hiremind/shared';
import { z } from 'zod';
import { isAbortError, ProviderError } from '../../llm/provider-error.js';
import { parseRetryAfter, RateLimitedError } from './retry.js';
import type {
  ChatMessage,
  ChatStreamEvent,
  ChatStreamRequest,
  ChatToolCall,
  LlmChatProvider,
  SttProvider,
} from './types.js';
import { pcmToWav } from './wav.js';

/**
 * F7 · Groq (capa gratuita, API compatible con OpenAI): Whisper para voz a texto y un modelo de
 * chat en streaming con funciones. La clave vive solo en el backend; nunca se registra ni se
 * copia a un error (los errores llevan mensajes fijos).
 */
export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface GroqOptions {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl?: string;
  /** Inyectable: los tests nunca llaman a Groq. */
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
}

/** Traduce el estado HTTP a un error normalizado (sin copiar el cuerpo: puede traer datos). */
function httpError(response: Response): ProviderError {
  if (response.status === 429) {
    return new RateLimitedError(parseRetryAfter(response.headers.get('retry-after')));
  }
  return new ProviderError('unavailable');
}

function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Normaliza errores de red/timeout; los de aborto del llamador se propagan tal cual. */
function networkError(error: unknown, signal: AbortSignal | undefined): unknown {
  if (error instanceof ProviderError) return error;
  if (signal?.aborted) return error;
  if (isAbortError(error) || (error instanceof Error && error.name === 'TimeoutError')) {
    return new ProviderError('timeout');
  }
  return new ProviderError('unavailable');
}

const transcriptionSchema = z.object({ text: z.string().max(20_000) });

/** Whisper en Groq (`whisper-large-v3-turbo` por defecto). */
export class GroqWhisperStt implements SttProvider {
  readonly name = 'groq';
  readonly model: string;
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: GroqOptions) {
    this.model = options.model;
    this.fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
    this.baseUrl = options.baseUrl ?? GROQ_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async transcribe(
    pcm16k: Buffer,
    { language, signal }: { readonly language: Language; readonly signal?: AbortSignal },
  ): Promise<string> {
    const form = new FormData();
    const wav = pcmToWav(pcm16k, VOICE_INPUT_SAMPLE_RATE);
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'turn.wav');
    form.append('model', this.model);
    form.append('language', language);
    form.append('response_format', 'json');
    form.append('temperature', '0');
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.options.apiKey}` },
        body: form,
        signal: withTimeout(signal, this.timeoutMs),
      });
    } catch (error) {
      throw networkError(error, signal);
    }
    if (!response.ok) throw httpError(response);
    let json: unknown;
    try {
      json = await response.json();
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ProviderError('invalid_output');
    }
    const parsed = transcriptionSchema.safeParse(json);
    if (!parsed.success) throw new ProviderError('invalid_output');
    return parsed.data.text.trim();
  }
}

// Un trozo del stream de chat (lo mínimo que usamos; lo demás se ignora).
const chatChunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullish(),
            tool_calls: z
              .array(
                z.object({
                  index: z.number().int().nonnegative().max(32),
                  id: z.string().max(200).nullish(),
                  function: z
                    .object({
                      name: z.string().max(100).nullish(),
                      arguments: z.string().max(20_000).nullish(),
                    })
                    .nullish(),
                }),
              )
              .nullish(),
          })
          .nullish(),
      }),
    )
    .default([]),
});

/** Mensajes en el formato de la API compatible con OpenAI. */
export function toOpenAiMessages(messages: readonly ChatMessage[]): Record<string, unknown>[] {
  return messages.map((message) => {
    switch (message.role) {
      case 'system':
      case 'user':
        return { role: message.role, content: message.content };
      case 'assistant':
        return {
          role: 'assistant',
          content: message.content,
          ...(message.toolCalls && message.toolCalls.length > 0
            ? {
                tool_calls: message.toolCalls.map((call) => ({
                  id: call.id,
                  type: 'function',
                  function: { name: call.name, arguments: call.arguments },
                })),
              }
            : {}),
        };
      case 'tool':
        return {
          role: 'tool',
          tool_call_id: message.toolCallId,
          name: message.name,
          content: message.content,
        };
    }
  });
}

/**
 * Parámetros propios de cada familia de modelos de Groq: los de razonamiento piensan poco y no
 * devuelven el razonamiento (la latencia de la voz manda).
 */
export function reasoningParams(model: string): Record<string, unknown> {
  if (model.startsWith('openai/gpt-oss')) {
    return { reasoning_effort: 'low', include_reasoning: false };
  }
  if (model.startsWith('qwen/')) return { reasoning_format: 'hidden' };
  return {};
}

/** Modelo de chat de Groq en streaming (SSE) con funciones. */
export class GroqChatLlm implements LlmChatProvider {
  readonly name = 'groq';
  readonly model: string;
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: GroqOptions) {
    this.model = options.model;
    this.fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
    this.baseUrl = options.baseUrl ?? GROQ_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  async *stream(request: ChatStreamRequest): AsyncIterable<ChatStreamEvent> {
    const signal = withTimeout(request.signal, this.timeoutMs);
    const body = {
      model: this.model,
      messages: toOpenAiMessages(request.messages),
      stream: true,
      temperature: 0.6,
      max_completion_tokens: request.maxTokens,
      ...(request.tools.length > 0
        ? {
            tools: request.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
            tool_choice: 'auto',
          }
        : {}),
      ...reasoningParams(this.model),
    };
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      throw networkError(error, request.signal);
    }
    if (!response.ok || !response.body) throw httpError(response);

    // Las llamadas a funciones llegan por partes (índice): se juntan y se emiten al final.
    const calls = new Map<number, { id: string; name: string; arguments: string }>();
    try {
      for await (const data of sseData(response.body)) {
        if (data === '[DONE]') break;
        let json: unknown;
        try {
          json = JSON.parse(data);
        } catch {
          throw new ProviderError('invalid_output');
        }
        if (typeof json === 'object' && json !== null && 'error' in json) {
          throw new ProviderError('unavailable');
        }
        const chunk = chatChunkSchema.safeParse(json);
        if (!chunk.success) throw new ProviderError('invalid_output');
        for (const choice of chunk.data.choices) {
          const content = choice.delta?.content;
          if (content) yield { type: 'text', delta: content };
          for (const part of choice.delta?.tool_calls ?? []) {
            const call = calls.get(part.index) ?? { id: '', name: '', arguments: '' };
            if (part.id) call.id = part.id;
            if (part.function?.name) call.name += part.function.name;
            if (part.function?.arguments) call.arguments += part.function.arguments;
            calls.set(part.index, call);
          }
        }
      }
    } catch (error) {
      throw networkError(error, request.signal);
    }
    for (const [index, call] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
      if (!call.name) continue;
      const done: ChatToolCall = {
        id: call.id || `call_${String(index)}`,
        name: call.name,
        arguments: call.arguments || '{}',
      };
      yield { type: 'tool_call', call: done };
    }
  }
}

/** Lee un cuerpo SSE y devuelve el contenido de cada línea `data:`. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (line.startsWith('data:')) yield line.slice(5).trim();
        newline = buffer.indexOf('\n');
      }
      // Tope de una línea sin terminar (protege la memoria ante una respuesta rara).
      if (buffer.length > 1_000_000) throw new ProviderError('invalid_output');
    }
    const rest = buffer.trim();
    if (rest.startsWith('data:')) yield rest.slice(5).trim();
  } finally {
    reader.releaseLock();
  }
}
