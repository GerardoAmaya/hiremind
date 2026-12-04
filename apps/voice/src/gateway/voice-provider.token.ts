import type { VoiceEngineSelector } from '../engine/engine-selector.js';
import type { InternalApiClient } from '../internal-api/internal-api.client.js';
import type { AudioEncoder } from '../recording/audio-encoder.js';
import type { RecordingStore } from '../recording/recording-store.js';

/** Dependencias externas del gateway (todas detrás de interfaces: los tests usan falsos). */
export interface VoiceGatewayDeps {
  /** F7 · Motores de voz en orden (VOICE_ENGINE_ORDER) con cortacircuitos compartidos. */
  readonly engines: VoiceEngineSelector;
  readonly internalApi: InternalApiClient;
  readonly encoder: AudioEncoder;
  readonly store: RecordingStore;
}

export const VOICE_DEPS = Symbol('VOICE_DEPS');
