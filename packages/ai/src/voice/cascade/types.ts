import type { Language } from '@hiremind/shared';

/**
 * F7 · Piezas intercambiables de la cascada de voz (voz a texto -> LLM -> texto a voz).
 * Cada una vive detrás de su interfaz: hoy Groq (Whisper y un modelo de chat) y la voz del
 * navegador; mañana Claude, Kokoro en un servidor o lo que convenga, sin tocar el gateway.
 * Los errores se normalizan con ProviderError (mensaje fijo, sin texto del proveedor).
 */

/** Voz a texto de un turno completo del candidato. */
export interface SttProvider {
  readonly name: string;
  readonly model: string;
  /** PCM 16-bit mono a 16 kHz. Devuelve el texto (vacío si no se entendió nada). */
  transcribe(
    pcm16k: Buffer,
    options: { readonly language: Language; readonly signal?: AbortSignal },
  ): Promise<string>;
}

/** Llamada a función pedida por el modelo. `arguments` es el JSON crudo (no confiable). */
export interface ChatToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

export type ChatMessage =
  | { readonly role: 'system'; readonly content: string }
  | { readonly role: 'user'; readonly content: string }
  | {
      readonly role: 'assistant';
      readonly content: string;
      readonly toolCalls?: readonly ChatToolCall[];
    }
  | {
      readonly role: 'tool';
      readonly toolCallId: string;
      readonly name: string;
      readonly content: string;
    };

export interface ChatToolDefinition {
  readonly name: string;
  readonly description: string;
  /** JSON Schema (tipo object). */
  readonly parameters: Readonly<Record<string, unknown>>;
}

export type ChatStreamEvent =
  | { readonly type: 'text'; readonly delta: string }
  | { readonly type: 'tool_call'; readonly call: ChatToolCall };

export interface ChatStreamRequest {
  readonly messages: readonly ChatMessage[];
  readonly tools: readonly ChatToolDefinition[];
  readonly maxTokens: number;
  readonly signal?: AbortSignal;
}

/** LLM conversacional en streaming con llamadas a funciones. */
export interface LlmChatProvider {
  readonly name: string;
  readonly model: string;
  stream(request: ChatStreamRequest): AsyncIterable<ChatStreamEvent>;
}

/**
 * Texto a voz. Dos formas:
 * - server: sintetiza en el backend y devuelve PCM 16-bit mono a 24 kHz (como Gemini Live).
 * - browser: la síntesis la hace el navegador del candidato (costo cero); la cascada emite
 *   eventos `speak` con el texto y el gateway se lo pasa a la sala.
 */
export type TtsProvider =
  | {
      readonly target: 'server';
      readonly name: string;
      synthesize(
        text: string,
        options: { readonly language: Language; readonly signal?: AbortSignal },
      ): AsyncIterable<Buffer>;
    }
  | { readonly target: 'browser'; readonly name: string };

/** Voz del navegador (Web Speech API `speechSynthesis`): ver apps/web/src/lib/voice/browser-tts.ts. */
export const BROWSER_SPEECH_TTS: TtsProvider = {
  target: 'browser',
  name: 'browser-speech-synthesis',
};
