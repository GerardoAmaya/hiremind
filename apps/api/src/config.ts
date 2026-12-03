import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { apiEnvSchema, parseEnv, type ApiEnv } from '@hiremind/shared';

export const API_ENV = Symbol('API_ENV');

/** Carga el .env de la raíz solo fuera de producción (en producción vienen de Secret Manager). */
export function loadApiEnv(): ApiEnv {
  const envFile = resolve(import.meta.dirname, '../../../.env');
  if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  return parseEnv(apiEnvSchema, process.env);
}
