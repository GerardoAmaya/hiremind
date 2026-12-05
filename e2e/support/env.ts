/**
 * Entorno del stack E2E: puertos, URLs y variables de la API, el gateway de voz y la web.
 *
 * Todo es local y desechable: base `hiremind_e2e_test` (se recrea en cada corrida), Mailpit, S3
 * compatible (SeaweedFS) y modos fixture de la IA. Ningún valor de aquí es un secreto real; las
 * llaves de IA de pago van vacías A PROPÓSITO (un .env local no las sobrescribe: Node no pisa
 * variables ya definidas, aunque estén vacías).
 */
import { resolve } from 'node:path';

const num = (value: string | undefined, fallback: number) =>
  value === undefined || value === '' ? fallback : Number(value);

export const REPO_ROOT = resolve(import.meta.dirname, '../..');

export const PORTS = {
  web: num(process.env.E2E_WEB_PORT, 3460),
  api: num(process.env.E2E_API_PORT, 4460),
  voice: num(process.env.E2E_VOICE_PORT, 4461),
};

const PG_HOST = process.env.E2E_PG_HOST ?? 'localhost';
const PG_PORT = num(process.env.E2E_PG_PORT, 5434);
export const DB_NAME = process.env.E2E_DB_NAME ?? 'hiremind_e2e_test';

export const URLS = {
  web: `http://localhost:${String(PORTS.web)}`,
  api: `http://localhost:${String(PORTS.api)}`,
  voiceWs: `ws://localhost:${String(PORTS.voice)}`,
  mailpit: process.env.E2E_MAILPIT_URL ?? 'http://localhost:8026',
  s3: process.env.E2E_S3_ENDPOINT ?? 'http://localhost:9100',
  migrationDb: `postgresql://hiremind:hiremind@${PG_HOST}:${String(PG_PORT)}/${DB_NAME}`,
  appDb: `postgresql://hiremind_app:hiremind_app@${PG_HOST}:${String(PG_PORT)}/${DB_NAME}`,
  platformDb: `postgresql://hiremind_platform:hiremind_platform@${PG_HOST}:${String(PG_PORT)}/${DB_NAME}`,
};

/** Valores de prueba (públicos, solo para este stack local). */
export const TEST_SECRETS = {
  jwt: 'e2e-jwt-secret-not-real-0123456789abcdef',
  edge: 'e2e-edge-proxy-secret-not-real-0123456789',
  internal: 'e2e-internal-api-secret-not-real-0123456789',
  runner: 'e2e-runner-shared-secret-not-real-0123456789',
  // 32 bytes en base64 (AES-256-GCM de los tests ocultos).
  hiddenTestsKey: Buffer.alloc(32, 7).toString('base64'),
};

/** Variables comunes: las llaves de IA de pago siempre vacías. */
const NO_PAID_AI = {
  ANTHROPIC_API_KEY: '',
  ANTHROPIC_MODEL: '',
  GEMINI_TEXT_MODEL: '',
  GROQ_API_KEY: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  SENTRY_DSN: '',
  NEXT_PUBLIC_SENTRY_DSN: '',
  TURNSTILE_SECRET_KEY: '',
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: '',
};

const S3_ENV = {
  S3_ENDPOINT: URLS.s3,
  S3_REGION: 'auto',
  S3_BUCKET: 'hiremind-e2e',
  S3_ACCESS_KEY_ID: 'local',
  S3_SECRET_ACCESS_KEY: 'local-secret',
  S3_FORCE_PATH_STYLE: 'true',
};

export const API_ENV: Record<string, string> = {
  ...NO_PAID_AI,
  ...S3_ENV,
  NODE_ENV: 'development',
  API_PORT: String(PORTS.api),
  DATABASE_URL: URLS.appDb,
  MIGRATION_DATABASE_URL: URLS.migrationDb,
  PLATFORM_DATABASE_URL: URLS.platformDb,
  CORS_ORIGINS: URLS.web,
  JWT_SECRET: TEST_SECRETS.jwt,
  TRUST_PROXY_HOPS: '0',
  // Con el secreto, la batería de seguridad simula IPs distintas (x-hm-client-ip) y así aísla
  // los rate limits de cada prueba sin reiniciar la API.
  EDGE_PROXY_SECRET: TEST_SECRETS.edge,
  WEB_BASE_URL: URLS.web,
  SMTP_HOST: process.env.E2E_SMTP_HOST ?? 'localhost',
  SMTP_PORT: process.env.E2E_SMTP_PORT ?? '1026',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  SMTP_SECURE: 'false',
  EMAIL_FROM: 'HireMind E2E <no-reply@hiremind.local>',
  GEMINI_API_KEY: '',
  INTERNAL_API_SECRET: TEST_SECRETS.internal,
  CLOUD_TASKS_QUEUE: '',
  CLOUD_TASKS_SA_EMAIL: '',
  API_PUBLIC_URL: '',
  GITHUB_APP_ID: '',
  GITHUB_APP_PRIVATE_KEY: '',
  GITHUB_APP_INSTALLATION_ID: '',
  GITHUB_ORG: '',
  GITHUB_APP_SLUG: '',
  GITHUB_APP_CLIENT_ID: '',
  GITHUB_APP_CLIENT_SECRET: '',
  GITHUB_RUNNER_REPO: '',
  // Webhook con secreto para probar que la firma es obligatoria.
  GITHUB_WEBHOOK_SECRET: 'e2e-github-webhook-secret-not-real',
  // Runner local = doble de E2E que responde por el callback firmado (sin Docker ni red).
  RUNNER_MODE: 'local',
  RUNNER_LOCAL_COMMAND: 'e2e/support/fake-runner.mjs',
  RUNNER_SHARED_SECRET: TEST_SECRETS.runner,
  HIDDEN_TESTS_KEY: TEST_SECRETS.hiddenTestsKey,
  // Cero gasto: retos, calificación, defensa e informe con salidas deterministas.
  CHALLENGE_GEN_SOURCE: 'fixture',
  GRADING_AI_SOURCE: 'fixture',
  DEFENSE_AI_SOURCE: 'fixture',
  REPORT_AI_SOURCE: 'fixture',
  TECHNICAL_AI_SOURCE: 'fixture',
  // Sin secreto de Turnstile en el E2E: la página de empleos acepta aplicaciones sin captcha
  // (el flag queda rechazado en producción por el esquema de entorno).
  CAREERS_TURNSTILE_BYPASS: 'true',
  DEMO_ENABLED: 'true',
  DEMO_MAX_PER_IP_PER_DAY: '50',
  DEMO_MAX_PER_DAY: '1000',
};

export const VOICE_ENV: Record<string, string> = {
  ...NO_PAID_AI,
  ...S3_ENV,
  NODE_ENV: 'development',
  VOICE_PORT: String(PORTS.voice),
  CORS_ORIGINS: URLS.web,
  // Valor de relleno: el E2E nunca abre una ronda en vivo (Gemini Live real).
  GEMINI_API_KEY: 'e2e-placeholder-gemini-key-never-used',
  API_INTERNAL_URL: URLS.api,
  INTERNAL_API_SECRET: TEST_SECRETS.internal,
};

export const WEB_ENV: Record<string, string> = {
  ...NO_PAID_AI,
  NODE_ENV: 'production',
  API_URL: URLS.api,
  NEXT_PUBLIC_API_URL: URLS.api,
  NEXT_PUBLIC_VOICE_WS_URL: URLS.voiceWs,
  MEDIA_SRC_ORIGINS: URLS.s3,
  EDGE_PROXY_SECRET: '',
};
