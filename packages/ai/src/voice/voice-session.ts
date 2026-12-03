import type { Language, Speaker } from '@hiremind/shared';

/** Eventos normalizados que cualquier proveedor de voz debe emitir. */
export type VoiceEvent =
  | { readonly type: 'audio'; readonly pcm24k: Buffer }
  | { readonly type: 'transcript'; readonly speaker: Speaker; readonly text: string }
  | { readonly type: 'interrupted' }
  | { readonly type: 'turn_complete' }
  | { readonly type: 'closed'; readonly reason: string }
  | { readonly type: 'error'; readonly kind: 'quota_exceeded' | 'provider_unavailable' };

export interface VoiceSessionOptions {
  readonly language: Language;
  readonly systemInstruction: string;
  readonly voiceName?: string;
}

/** Sesión de voz a voz en curso (patrón Strategy: Gemini Live o cascada). */
export interface VoiceSession {
  /** Audio del candidato: PCM 16-bit mono a 16 kHz. */
  sendAudio(pcm16k: Buffer): void;
  /** El micrófono se apagó. */
  endAudio(): void;
  close(): void;
}

export interface VoiceProvider {
  readonly name: string;
  connect(
    options: VoiceSessionOptions,
    onEvent: (event: VoiceEvent) => void,
  ): Promise<VoiceSession>;
}
