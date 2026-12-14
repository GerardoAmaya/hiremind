import { z } from 'zod';
import { VOICE_MAX_SESSION_SECONDS_CAP } from './behavioral.js';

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
// z.coerce.boolean() convierte "false" en true: se aceptan solo los literales.
// En un .env, `CLAVE=` llega como '': se trata igual que no definirla.
const blankAsUndefined = (value: unknown) => (value === '' ? undefined : value);
const optionalString = (min: number) =>
  z.preprocess(blankAsUndefined, z.string().min(min).optional());

const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

// Lista de orígenes permitidos para CORS, separada por comas. Solo http(s).
const originList = z
  .string()
  .min(1)
  .transform((value) => value.split(',').map((o) => o.trim()))
  .pipe(z.array(z.url({ protocol: /^https?$/ })).min(1));

const apiEnvObject = z.object({
  NODE_ENV: nodeEnv,
  API_PORT: port.default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // Opcional: los jobs van por Cloud Tasks (F3) y los rate limits viven en memoria.
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  CORS_ORIGINS: originList,
  // Secreto HS256 de los access tokens. Mínimo 32 caracteres (256 bits si es aleatorio).
  JWT_SECRET: z.string().min(32),
  // Proxy de confianza delante de la API: 0 = conexión directa (local), 1 = Cloud Run (su front
  // end agrega la IP real al final de X-Forwarded-For). Valores mayores se acotan a 1: la URL de
  // Cloud Run es pública y un salto más dejaría al cliente elegir su IP con X-Forwarded-For.
  // El salto de Vercel se verifica con EDGE_PROXY_SECRET, no con X-Forwarded-For.
  TRUST_PROXY_HOPS: z.coerce
    .number()
    .int()
    .min(0)
    .max(5)
    .default(0)
    .transform((hops) => Math.min(hops, 1)),
  // Secreto compartido con el proxy de la web (cabecera x-hm-edge). Solo servidor, mínimo 32
  // caracteres. Opcional en local y tests; obligatorio en producción (ver el refine de abajo).
  EDGE_PROXY_SECRET: optionalString(32),

  // Origen de la web para armar los links de los correos (magic link del candidato).
  WEB_BASE_URL: z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, '')),

  // Almacenamiento S3 compatible: SeaweedFS en local, Cloudflare R2 en producción.
  S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
  S3_REGION: z.string().min(1).default('auto'),
  S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanFlag.default(false),

  // Correo SMTP: Mailpit en local; en producción un SMTP con capa gratuita.
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_USER: optionalString(1),
  SMTP_PASSWORD: optionalString(1),
  SMTP_SECURE: booleanFlag.default(false),
  EMAIL_FROM: z.string().min(3).max(200),

  // Entrada con Google (OpenID Connect). Opcionales: sin ambas, el proveedor queda desactivado.
  GOOGLE_CLIENT_ID: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[\w.-]+\.apps\.googleusercontent\.com$/, 'must be a Google OAuth client id')
      .optional(),
  ),
  GOOGLE_CLIENT_SECRET: optionalString(10),

  // IA de texto (packages/ai). Las llaves son opcionales: sin ellas las tareas de IA responden 503.
  GEMINI_API_KEY: optionalString(20),
  GEMINI_TEXT_MODEL: optionalString(1),
  ANTHROPIC_API_KEY: optionalString(20),
  ANTHROPIC_MODEL: optionalString(1),
  /** Modelo de Claude para generar retos (por defecto claude-sonnet-5-5, la mitad que Opus). */
  ANTHROPIC_CHALLENGE_MODEL: optionalString(1),
  // Tope global de gasto mensual en IA de pago (USD) y cuota diaria de llamadas por empresa.
  AI_MONTHLY_BUDGET_USD: z.coerce.number().min(0).max(1000).default(5),
  AI_DAILY_CALLS_PER_ORG: z.coerce.number().int().min(0).max(10_000).default(50),
  // Cuentas de candidato · "Importar desde CV" (IA desde el público, siempre en Gemini gratis):
  // tope global de llamadas por día UTC y por cuenta. 0 apaga la importación (falla controlada).
  CANDIDATE_AI_IMPORTS_PER_DAY: z.coerce.number().int().min(0).max(10_000).default(100),
  CANDIDATE_AI_IMPORTS_PER_ACCOUNT_PER_DAY: z.coerce.number().int().min(0).max(50).default(3),

  // F3 · Rutas internas gateway de voz -> API (firma HMAC). Mínimo 32 caracteres.
  INTERNAL_API_SECRET: z.string().min(32),
  // Minutos de voz por empresa y día (ronda conductual y defensa).
  ORG_VOICE_MINUTES_PER_DAY: z.coerce.number().int().min(0).max(1440).default(60),
  // Cola de jobs: sin CLOUD_TASKS_QUEUE se usa la cola en proceso (local y tests).
  // Formato: projects/<id>/locations/<región>/queues/<nombre>.
  CLOUD_TASKS_QUEUE: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^projects\/[\w-]+\/locations\/[\w-]+\/queues\/[\w-]+$/, 'must be a queue path')
      .optional(),
  ),
  // Cuenta de servicio con la que Cloud Tasks firma el token OIDC; la API solo acepta ese email.
  CLOUD_TASKS_SA_EMAIL: z.preprocess(blankAsUndefined, z.email().optional()),
  // URL pública de la API (audiencia del token OIDC y destino de las tareas).
  API_PUBLIC_URL: z.preprocess(
    blankAsUndefined,
    z
      .url({ protocol: /^https?$/ })
      .transform((value) => value.replace(/\/+$/, ''))
      .optional(),
  ),

  // F4 · Motor de retos. Todo lo de GitHub es opcional: sin la App configurada se usa un doble en
  // memoria fuera de producción, y en producción el inicio del reto responde 503.
  GITHUB_APP_ID: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^\d{1,12}$/)
      .optional(),
  ),
  // Llave privada PEM de la GitHub App, en base64 (una sola línea en el .env / Secret Manager).
  GITHUB_APP_PRIVATE_KEY: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9+/=\s]{100,20000}$/, 'must be a base64-encoded PEM')
      .optional(),
  ),
  GITHUB_APP_INSTALLATION_ID: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^\d{1,15}$/)
      .optional(),
  ),
  // Organización de GitHub donde viven las plantillas y los repos de los candidatos.
  GITHUB_ORG: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/, 'must be a GitHub org')
      .optional(),
  ),
  // Secreto del webhook (X-Hub-Signature-256). Sin él, el webhook rechaza todo.
  GITHUB_WEBHOOK_SECRET: optionalString(20),
  // F4.6 · Repo base propio: la empresa instala la App en su organización. Las tres son opcionales;
  // sin ellas la conexión de repos de empresa queda desactivada (la API arranca igual).
  // Slug público de la App (github.com/apps/<slug>).
  GITHUB_APP_SLUG: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,33}$/, 'must be a GitHub App slug')
      .optional(),
  ),
  // Client id y secreto OAuth de la App: canjean el `code` del callback por un token de usuario
  // que prueba que la instalación es suya (nunca se guarda ni se registra).
  GITHUB_APP_CLIENT_ID: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9.]{8,64}$/, 'must be a GitHub App client id')
      .optional(),
  ),
  GITHUB_APP_CLIENT_SECRET: optionalString(20),
  // Repo (owner/name) con el workflow run.yml del runner de tests ocultos.
  GITHUB_RUNNER_REPO: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/, 'must be owner/repo')
      .optional(),
  ),
  // Dónde corren los tests ocultos. Sin valor: `fake` en test, `local` en desarrollo y `github`
  // en producción (ver resolveRunnerMode).
  RUNNER_MODE: z.preprocess(blankAsUndefined, z.enum(['local', 'github', 'fake']).optional()),
  // Firma HMAC de los resultados del runner (runner -> API). Mínimo 32 caracteres.
  RUNNER_SHARED_SECRET: optionalString(32),
  // Llave AES-256-GCM de los tests ocultos: 32 bytes en base64 (la misma en el runner).
  HIDDEN_TESTS_KEY: z.preprocess(
    blankAsUndefined,
    z
      .string()
      // 32 bytes en base64 estándar = 43 caracteres + un '=' de relleno.
      .regex(/^[A-Za-z0-9+/]{43}=$/, 'must be 32 bytes in base64')
      .optional(),
  ),
  // Modo local: ruta del CLI del runner (node <ruta> run, solicitud por stdin).
  RUNNER_LOCAL_COMMAND: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[\w./ -]{1,500}\.(?:c|m)?js$/, 'must be a path to a .js file')
      .optional(),
  ),
  // Generaciones de reto por empresa y día UTC (cada una cuesta tokens de Claude).
  ORG_CHALLENGE_GENERATIONS_PER_DAY: z.coerce.number().int().min(0).max(100).default(5),
  // Origen del reto al generar: `ai` (por defecto) o `fixture` = retos de muestra del runner
  // (apps/runner/fixtures), deterministas y sin gastar IA, para demos y E2E locales. Solo
  // fuera de producción: allí la imagen no trae las muestras y la validación lo rechaza.
  CHALLENGE_GEN_SOURCE: z.preprocess(blankAsUndefined, z.enum(['ai', 'fixture']).optional()),
  // F5 · Origen de las partes con IA de la calificación (code review, rúbricas, BUGS.md): `ai`
  // (por defecto) o `fixture` = salidas deterministas construidas desde el propio texto del
  // candidato (citas reales), sin gastar IA, para demos locales. Prohibido en producción.
  GRADING_AI_SOURCE: z.preprocess(blankAsUndefined, z.enum(['ai', 'fixture']).optional()),
  // F6 · Origen del banco de preguntas y de la evaluación de la defensa: `ai` (por defecto) o
  // `fixture` = bancos y evaluaciones deterministas desde la calificación y la transcripción,
  // sin gastar IA, para demos locales y E2E. Prohibido en producción.
  DEFENSE_AI_SOURCE: z.preprocess(blankAsUndefined, z.enum(['ai', 'fixture']).optional()),
  // F7 · Origen de la narrativa del informe (veredicto) y del resumen para el candidato: `ai`
  // (por defecto) o `fixture` = salidas deterministas desde el catálogo de evidencia de la
  // entrevista, sin gastar IA, para demos locales y E2E. Prohibido en producción.
  REPORT_AI_SOURCE: z.preprocess(blankAsUndefined, z.enum(['ai', 'fixture']).optional()),
  // Modo TECHNICAL_INTERVIEW · Origen de las preguntas generadas y de la evaluación de la
  // entrevista técnica: `ai` (por defecto) o `fixture` = salidas deterministas (citas reales de la
  // transcripción), sin gastar IA, para demos locales y E2E. Prohibido en producción.
  TECHNICAL_AI_SOURCE: z.preprocess(blankAsUndefined, z.enum(['ai', 'fixture']).optional()),

  // F8 · Panel de la plataforma: conexión con el rol `hiremind_platform` (políticas explícitas,
  // sin BYPASSRLS). Opcional: sin ella el panel /v1/admin queda apagado (404).
  PLATFORM_DATABASE_URL: z.preprocess(
    blankAsUndefined,
    z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  ),
  // F8 · Cuotas por empresa por defecto (el panel puede fijar otras por empresa).
  ORG_INTERVIEWS_PER_DAY: z.coerce.number().int().min(0).max(1000).default(25),
  ORG_AI_MONTHLY_BUDGET_USD: z.coerce.number().min(0).max(1000).default(2),
  // F8 · Demo público. Apagado = POST /v1/demo/start responde 404.
  DEMO_ENABLED: booleanFlag.default(true),
  DEMO_MAX_PER_IP_PER_DAY: z.coerce.number().int().min(1).max(100).default(3),
  DEMO_MAX_PER_DAY: z.coerce.number().int().min(1).max(10_000).default(200),
  // Cloudflare Turnstile (gratis). Opcional: sin él solo aplican los límites por IP.
  TURNSTILE_SECRET_KEY: optionalString(10),
  // Página de empleos: el formulario de aplicación SIEMPRE exige Turnstile en producción (sin
  // secreto responde captcha_failed). Fuera de producción, sin secreto, este atajo lo salta para
  // desarrollo y tests; en producción la API no arranca con él encendido.
  CAREERS_TURNSTILE_BYPASS: booleanFlag.default(false),
  // F8 · Sentry (capa gratuita). Sin DSN queda apagado.
  SENTRY_DSN: z.preprocess(blankAsUndefined, z.url({ protocol: /^https$/ }).optional()),
  SENTRY_ENVIRONMENT: optionalString(1),
  SENTRY_RELEASE: optionalString(1),
});

export const apiEnvSchema = apiEnvObject.superRefine((env, ctx) => {
  // Sin el secreto, todo el tráfico del navegador compartiría la IP de salida de Vercel en los
  // rate limits: en producción la API no arranca sin él.
  if (env.NODE_ENV === 'production' && env.EDGE_PROXY_SECRET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['EDGE_PROXY_SECRET'],
      message: 'is required in production',
    });
  }
  if (env.NODE_ENV === 'production' && env.CAREERS_TURNSTILE_BYPASS) {
    ctx.addIssue({
      code: 'custom',
      path: ['CAREERS_TURNSTILE_BYPASS'],
      message: 'is not allowed in production',
    });
  }
  if (env.NODE_ENV === 'production' && env.CHALLENGE_GEN_SOURCE === 'fixture') {
    ctx.addIssue({
      code: 'custom',
      path: ['CHALLENGE_GEN_SOURCE'],
      message: 'fixture is not allowed in production',
    });
  }
  if (env.NODE_ENV === 'production' && env.GRADING_AI_SOURCE === 'fixture') {
    ctx.addIssue({
      code: 'custom',
      path: ['GRADING_AI_SOURCE'],
      message: 'fixture is not allowed in production',
    });
  }
  if (env.NODE_ENV === 'production' && env.DEFENSE_AI_SOURCE === 'fixture') {
    ctx.addIssue({
      code: 'custom',
      path: ['DEFENSE_AI_SOURCE'],
      message: 'fixture is not allowed in production',
    });
  }
  if (env.NODE_ENV === 'production' && env.REPORT_AI_SOURCE === 'fixture') {
    ctx.addIssue({
      code: 'custom',
      path: ['REPORT_AI_SOURCE'],
      message: 'fixture is not allowed in production',
    });
  }
  if (env.NODE_ENV === 'production' && env.TECHNICAL_AI_SOURCE === 'fixture') {
    ctx.addIssue({
      code: 'custom',
      path: ['TECHNICAL_AI_SOURCE'],
      message: 'fixture is not allowed in production',
    });
  }
});
export type ApiEnv = z.infer<typeof apiEnvSchema>;

/** F4.6: ¿está configurada la conexión de repos de empresa (slug + OAuth de la App)? */
export function isOrgRepoConnectEnabled(
  env: Pick<ApiEnv, 'GITHUB_APP_SLUG' | 'GITHUB_APP_CLIENT_ID' | 'GITHUB_APP_CLIENT_SECRET'>,
): boolean {
  return (
    env.GITHUB_APP_SLUG !== undefined &&
    env.GITHUB_APP_CLIENT_ID !== undefined &&
    env.GITHUB_APP_CLIENT_SECRET !== undefined
  );
}

export type RunnerMode = 'local' | 'github' | 'fake';

/** Modo del runner: el explícito, o el por defecto del entorno. */
export function resolveRunnerMode(env: Pick<ApiEnv, 'NODE_ENV' | 'RUNNER_MODE'>): RunnerMode {
  if (env.RUNNER_MODE !== undefined) return env.RUNNER_MODE;
  if (env.NODE_ENV === 'test') return 'fake';
  return env.NODE_ENV === 'production' ? 'github' : 'local';
}

export const voiceEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  VOICE_PORT: port.default(4001),
  CORS_ORIGINS: originList,
  GEMINI_API_KEY: z.string().min(20),
  GEMINI_LIVE_MODEL: z.string().min(1).default('gemini-3.8-live'),
  // Silencio (ms) que Gemini espera antes de cerrar el turno del candidato. Vacío = valor del proveedor.
  GEMINI_VAD_SILENCE_MS: z.coerce.number().int().min(100).max(2000).optional(),
  // Límite de duración de una sesión de voz (protege la cuota gratuita). Cada ronda usa el
  // `maxSeconds` que devuelve la API, acotado por este valor (29 min: la entrevista técnica del
  // modo TECHNICAL_INTERVIEW dura hasta 28; la conductual y la defensa siguen con sus topes).
  VOICE_MAX_SESSION_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .max(VOICE_MAX_SESSION_SECONDS_CAP)
    .default(1740),

  // Quién decide el fin del turno del candidato: 'manual' = el gateway (detector propio con
  // margen VOICE_TURN_HANGOVER_MS, no corta pausas para pensar); 'provider' = VAD del proveedor.
  VOICE_TURN_DETECTION: z.enum(['manual', 'provider']).default('manual'),
  VOICE_TURN_HANGOVER_MS: z.coerce.number().int().min(500).max(3000).default(1300),

  // F7 · Cascada de respaldo (Groq Whisper + LLM de Groq; la voz la sintetiza el navegador).
  // Sin GROQ_API_KEY la cascada queda desactivada: el gateway arranca igual y lo dice en el log.
  GROQ_API_KEY: optionalString(20),
  GROQ_STT_MODEL: z.string().min(1).max(100).default('whisper-large-v3-turbo'),
  GROQ_CHAT_MODEL: z.string().min(1).max(100).default('openai/gpt-oss-120b'),
  // Orden de los motores: el primero disponible (cortacircuitos cerrado) gana.
  VOICE_ENGINE_ORDER: z
    .string()
    .default('gemini,cascade')
    .transform((value) => value.split(',').map((item) => item.trim()))
    .pipe(
      z
        .array(z.enum(['gemini', 'cascade']))
        .min(1)
        .refine((items) => new Set(items).size === items.length, 'engines must not repeat'),
    ),

  // F3 · Canje de tickets y cierre de sesiones contra la API (firma HMAC, ver behavioral.ts).
  API_INTERNAL_URL: z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, '')),
  INTERNAL_API_SECRET: z.string().min(32),

  // Grabaciones: el gateway sube a la clave que le da la API (mismo bucket que la API).
  S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
  S3_REGION: z.string().min(1).default('auto'),
  S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanFlag.default(false),

  // F8 · Sentry (capa gratuita). Sin DSN queda apagado.
  SENTRY_DSN: z.preprocess(blankAsUndefined, z.url({ protocol: /^https$/ }).optional()),
  SENTRY_ENVIRONMENT: optionalString(1),
  SENTRY_RELEASE: optionalString(1),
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
  // F8 · Site key pública de Cloudflare Turnstile para el demo (opcional).
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.preprocess(
    blankAsUndefined,
    z
      .string()
      .regex(/^[\w-]{10,100}$/)
      .optional(),
  ),
});
export type WebPublicEnv = z.infer<typeof webPublicEnvSchema>;

// Variables SOLO de servidor de la web (next.config y código de servidor). Nunca llegan al navegador.
export const webServerEnvSchema = z.object({
  // Origen de la API. Next reescribe /api/* hacia aquí para que las cookies sean de primera parte.
  API_URL: z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, '')),
  // Mismo secreto que la API: src/proxy.ts lo manda en x-hm-edge junto con la IP real del
  // cliente. Sin él, la API cae a la IP del salto de Cloud Run (la de Vercel).
  EDGE_PROXY_SECRET: optionalString(32),
});
export type WebServerEnv = z.infer<typeof webServerEnvSchema>;
