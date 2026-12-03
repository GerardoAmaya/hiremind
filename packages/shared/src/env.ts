import { z } from 'zod';

// Error controlado: lista solo los NOMBRES de las variables inválidas, nunca sus valores.
export class EnvValidationError extends Error {
  constructor(public readonly issues: readonly string[]) {
    super(`Invalid environment variables:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Valida variables de entorno contra un esquema Zod al arrancar.
 * Falla rápido para que ningún servicio arranque mal configurado.
 */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const key = issue.path.join('.') || '(root)';
      return `${key}: ${issue.message}`;
    });
    throw new EnvValidationError(issues);
  }
  return result.data;
}

const nodeEnv = z.enum(['development', 'test', 'production']).default('development');
const port = z.coerce.number().int().min(1).max(65535);

// Lista de orígenes permitidos para CORS, separada por comas. Solo http(s).
const originList = z
  .string()
  .min(1)
  .transform((value) => value.split(',').map((o) => o.trim()))
  .pipe(z.array(z.url({ protocol: /^https?$/ })).min(1));

export const apiEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  API_PORT: port.default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // Opcional hasta F3 (BullMQ): en F1 los rate limits viven en memoria.
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  CORS_ORIGINS: originList,
  // Secreto HS256 de los access tokens. Mínimo 32 caracteres (256 bits si es aleatorio).
  JWT_SECRET: z.string().min(32),
  // Saltos de proxy de confianza para leer la IP real (X-Forwarded-For). 0 = conexión directa.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const voiceEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  VOICE_PORT: port.default(4001),
  CORS_ORIGINS: originList,
  GEMINI_API_KEY: z.string().min(20),
  GEMINI_LIVE_MODEL: z.string().min(1).default('gemini-3.8-live'),
  // Silencio (ms) que Gemini espera antes de cerrar el turno del candidato. Vacío = valor del proveedor.
  GEMINI_VAD_SILENCE_MS: z.coerce.number().int().min(100).max(2000).optional(),
  // Límite de duración de una sesión de voz (protege la cuota gratuita).
  VOICE_MAX_SESSION_SECONDS: z.coerce.number().int().min(30).max(900).default(600),
});
export type VoiceEnv = z.infer<typeof voiceEnvSchema>;

// Solo variables públicas del navegador: nunca secretos aquí.
export const webPublicEnvSchema = z.object({
  NEXT_PUBLIC_API_URL: z.url({ protocol: /^https?$/ }),
  NEXT_PUBLIC_VOICE_WS_URL: z.url({ protocol: /^wss?$/ }),
  // Ruta del modelo GLB de Avaturn (mismo origen). Sin valor, el avatar usa el modo 2D.
  NEXT_PUBLIC_AVATAR_URL: z
    .string()
    .regex(/^\/[\w\-/.]+\.glb$/, 'must be a same-origin path ending in .glb')
    .optional(),
});
export type WebPublicEnv = z.infer<typeof webPublicEnvSchema>;

// Variables SOLO de servidor de la web (next.config y código de servidor). Nunca llegan al navegador.
export const webServerEnvSchema = z.object({
  // Origen de la API. Next reescribe /api/* hacia aquí para que las cookies sean de primera parte.
  API_URL: z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, '')),
});
export type WebServerEnv = z.infer<typeof webServerEnvSchema>;
