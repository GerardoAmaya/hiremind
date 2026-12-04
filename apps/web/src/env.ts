import { parseEnv, webPublicEnvSchema } from '@hiremind/shared';
import { parseSentryDsn } from './lib/sentry/dsn';

// Next solo inyecta NEXT_PUBLIC_* si se referencian de forma literal.
export const publicEnv = parseEnv(webPublicEnvSchema, {
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_VOICE_WS_URL: process.env.NEXT_PUBLIC_VOICE_WS_URL,
  NEXT_PUBLIC_AVATAR_URL: process.env.NEXT_PUBLIC_AVATAR_URL || undefined,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
});

/**
 * DSN público de Sentry para la web (opcional). El esquema compartido de F8 no lo incluye, así
 * que se valida aquí: un DSN inválido deja el reporte apagado en lugar de romper el arranque.
 */
export const sentryDsn = parseSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
