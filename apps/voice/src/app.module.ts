import { Module, type DynamicModule } from '@nestjs/common';
import { GeminiLiveProvider, type VoiceProvider } from '@hiremind/ai';
import type { VoiceEnv } from '@hiremind/shared';
import { VOICE_ENV } from './config.js';
import { VOICE_PROVIDER } from './gateway/voice-provider.token.js';
import { VoiceServer } from './gateway/voice.server.js';
import { HealthController } from './health.controller.js';

@Module({})
export class AppModule {
  /** `provider` permite inyectar un proveedor falso en los tests. */
  static register(env: VoiceEnv, provider?: VoiceProvider): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [
        { provide: VOICE_ENV, useValue: env },
        {
          provide: VOICE_PROVIDER,
          useValue:
            provider ??
            new GeminiLiveProvider(env.GEMINI_API_KEY, env.GEMINI_LIVE_MODEL, {
              silenceDurationMs: env.GEMINI_VAD_SILENCE_MS,
            }),
        },
        VoiceServer,
      ],
    };
  }
}
