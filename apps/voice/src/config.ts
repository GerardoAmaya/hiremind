import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv, voiceEnvSchema, type VoiceEnv } from '@hiremind/shared';

export const VOICE_ENV = Symbol('VOICE_ENV');

/** Carga el .env de la raíz solo fuera de producción (en producción vienen de Secret Manager). */
export function loadVoiceEnv(): VoiceEnv {
  const envFile = resolve(import.meta.dirname, '../../../.env');
  if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  return parseEnv(voiceEnvSchema, process.env);
}
