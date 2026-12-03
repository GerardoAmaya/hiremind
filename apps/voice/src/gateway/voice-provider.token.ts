import type { VoiceProvider } from '@hiremind/ai';
import type { InternalApiClient } from '../internal-api/internal-api.client.js';
import type { AudioEncoder } from '../recording/audio-encoder.js';
import type { RecordingStore } from '../recording/recording-store.js';

/** Dependencias externas del gateway (todas detrás de interfaces: los tests usan falsos). */
export interface VoiceGatewayDeps {
  readonly provider: VoiceProvider;
  readonly internalApi: InternalApiClient;
  readonly encoder: AudioEncoder;
  readonly store: RecordingStore;
}

export const VOICE_DEPS = Symbol('VOICE_DEPS');
