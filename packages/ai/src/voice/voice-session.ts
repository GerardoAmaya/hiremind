import type { Language, Speaker, VoiceTtsTarget } from '@hiremind/shared';

/** Proveedores de voz soportados (coincide con `provider` del reporte de cierre). */
export type VoiceProviderName = 'gemini-live' | 'cascade';

/** Eventos normalizados que cualquier proveedor de voz debe emitir. */
export type VoiceEvent =
  | { readonly type: 'audio'; readonly pcm24k: Buffer }
  /**
   * Fragmento de transcripción (un trozo, no el texto acumulado). `finished` lo marca el proveedor
   * cuando sabe que la transcripción de ese audio terminó; el gateway arma los turnos.
   */
  | {
      readonly type: 'transcript';
      readonly speaker: Speaker;
      readonly text: string;
      readonly finished: boolean;
    }
  /**
   * El modelo pide ejecutar una función declarada en `tools`. `args` son los argumentos tal como
   * los mandó el modelo (F6: `show_code`): datos NO confiables que el gateway valida siempre.
   */
  | {
      readonly type: 'tool_call';
      readonly id: string;
      readonly name: string;
      readonly args?: Readonly<Record<string, unknown>>;
    }
  /**
   * F7 · Cascada con voz del navegador: frase del entrevistador que el navegador debe sintetizar.
   * El texto también llega como `transcript` (los subtítulos no dependen de esto).
   */
  | { readonly type: 'speak'; readonly text: string }
  | { readonly type: 'interrupted' }
  | { readonly type: 'turn_complete' }
  | { readonly type: 'closed'; readonly reason: string }
  | { readonly type: 'error'; readonly kind: 'quota_exceeded' | 'provider_unavailable' };

/** Función que el modelo puede llamar. */
export interface VoiceToolDeclaration {
  readonly name: string;
  readonly description: string;
  /** JSON Schema (tipo `object`) de los argumentos. Sin él, la función no lleva parámetros. */
  readonly parameters?: Readonly<Record<string, unknown>>;
}

export interface VoiceSessionOptions {
  readonly language: Language;
  readonly systemInstruction: string;
  readonly voiceName?: string;
  readonly tools?: readonly VoiceToolDeclaration[];
  /** Transcripción del audio de entrada y de salida. Por defecto ambas activas. */
  readonly transcription?: { readonly input?: boolean; readonly output?: boolean };
  /**
   * Quién decide cuándo termina el turno del candidato:
   * - 'provider': el VAD del proveedor (por defecto).
   * - 'manual': el gateway marca `activityStart`/`activityEnd` con su propio detector.
   */
  readonly turnDetection?: 'provider' | 'manual';
  /**
   * F7 · Conversación previa de ESTA sesión (cambio de motor a mitad de la ronda). La cascada la
   * usa como historial; Gemini Live la recibe como contexto de texto. Datos del candidato: no se
   * registran nunca.
   */
  readonly history?: readonly { readonly speaker: Speaker; readonly text: string }[];
}

/** F7 · Lo que el gateway necesita saber de un motor para adaptar la sala. */
export interface VoiceProviderCapabilities {
  /** Dónde se sintetiza la voz: 'server' (audio PCM) o 'browser' (eventos `speak`). */
  readonly tts: VoiceTtsTarget;
  /** true si los turnos del candidato los marca el navegador (o el gateway), nunca el proveedor. */
  readonly clientTurns: boolean;
}

export const GEMINI_LIVE_CAPABILITIES: VoiceProviderCapabilities = {
  tts: 'server',
  clientTurns: false,
};

/** Sesión de voz a voz en curso (patrón Strategy: Gemini Live o cascada). */
export interface VoiceSession {
  /** Audio del candidato: PCM 16-bit mono a 16 kHz. */
  sendAudio(pcm16k: Buffer): void;
  /** El micrófono se apagó. */
  endAudio(): void;
  /**
   * Turno de texto del cliente, invisible para el candidato (notas del sistema: arranque, cierre).
   * Con `respond: true` el modelo responde de inmediato; si no, queda como contexto.
   */
  sendText(text: string, options: { readonly respond: boolean }): void;
  /**
   * Turnos manuales (`turnDetection: 'manual'`): el candidato empezó / terminó de hablar.
   * `activityStart` mientras el entrevistador habla lo interrumpe. Sin efecto en modo 'provider'.
   */
  activityStart(): void;
  activityEnd(): void;
  /** Respuesta a un `tool_call` (mismo `id` y `name`). */
  sendToolResponse(id: string, name: string, response: Readonly<Record<string, unknown>>): void;
  close(): void;
}

export interface VoiceProvider {
  readonly name: VoiceProviderName;
  /** Modelo concreto, para trazabilidad en el reporte de la sesión. */
  readonly model: string;
  /** F7 · Sin definir = como Gemini Live (audio del servidor, turnos del proveedor o del gateway). */
  readonly capabilities?: VoiceProviderCapabilities;
  connect(
    options: VoiceSessionOptions,
    onEvent: (event: VoiceEvent) => void,
  ): Promise<VoiceSession>;
}
