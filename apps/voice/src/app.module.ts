import { Logger, Module, type DynamicModule } from '@nestjs/common';
import type { VoiceEnv } from '@hiremind/shared';
import { VOICE_ENV } from './config.js';
import { enginesFromEnv } from './engine/engines-from-env.js';
import { VOICE_DEPS, type VoiceGatewayDeps } from './gateway/voice-provider.token.js';
import { VoiceServer } from './gateway/voice.server.js';
import { HealthController } from './health.controller.js';
import { HttpInternalApiClient } from './internal-api/internal-api.client.js';
import { FfmpegOpusEncoder } from './recording/audio-encoder.js';
import { S3RecordingStore } from './recording/recording-store.js';

/** Dependencias reales a partir del entorno. */
export function defaultVoiceDeps(env: VoiceEnv): VoiceGatewayDeps {
  return {
    engines: enginesFromEnv(env, new Logger('VoiceEngines')),
    internalApi: new HttpInternalApiClient({
      baseUrl: env.API_INTERNAL_URL,
      secret: env.INTERNAL_API_SECRET,
    }),
    encoder: new FfmpegOpusEncoder(),
    store: new S3RecordingStore(env),
  };
}

@Module({})
export class AppModule {
  /** `deps` permite inyectar dependencias falsas en los tests. */
  static register(env: VoiceEnv, deps: VoiceGatewayDeps = defaultVoiceDeps(env)): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [
        { provide: VOICE_ENV, useValue: env },
        { provide: VOICE_DEPS, useValue: deps },
        VoiceServer,
      ],
    };
  }
}
