import { parseEnv, webPublicEnvSchema } from '@hiremind/shared';

// Next solo inyecta NEXT_PUBLIC_* si se referencian de forma literal.
export const publicEnv = parseEnv(webPublicEnvSchema, {
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_VOICE_WS_URL: process.env.NEXT_PUBLIC_VOICE_WS_URL,
  NEXT_PUBLIC_AVATAR_URL: process.env.NEXT_PUBLIC_AVATAR_URL || undefined,
});
