import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { ApiEnv, SessionResponse } from '@hiremind/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AiCallRecorder } from '@hiremind/ai';
import { AI_CALL_RECORDER, type AiRequestBuilders } from '../ai/ai.providers.js';
import { AppModule } from '../app.module.js';
import type { GoogleOidcClient } from '../auth/google/google-oidc.client.js';
import type { FetchLike } from '../candidate-account/google-photo.js';
import { configureApp } from '../bootstrap.js';
import { NoopRateLimiter, type RateLimiter } from '../common/rate-limit/rate-limiter.js';
import { DbService } from '../db/db.service.js';
import { type EmailService, MemoryEmailService } from '../email/email.service.js';
import type { CloudTasksTokenVerifier } from '../queue/cloud-tasks-oidc.js';
import { InlineJobQueue, type JobQueue } from '../queue/job-queue.js';
import { MemoryStorageService, type StorageService } from '../storage/storage.service.js';
import { FakeGitHubGateway } from '../challenge/github/fake-github.gateway.js';
import { FakeGitHubUserAuth } from '../challenge/org-repo/github-user-auth.js';
import { FakeRunner } from '../challenge/runner/test-runner.js';
import type { TurnstileVerifier } from '../demo/turnstile.js';
import { FakeAiService, fakeAiRequests } from './fake-ai.js';
import { TEST_DB } from './test-db.js';

export const TEST_ORIGIN = 'http://localhost:3000';
/** Secreto HMAC del gateway de voz en los tests (solo de prueba). */
export const TEST_INTERNAL_SECRET = 'test-only-internal-secret-with-32-plus-chars';
/** F4: secretos solo de prueba (runner, webhook y llave de los tests ocultos). */
export const TEST_RUNNER_SECRET = 'test-only-runner-secret-with-32-plus-chars';
export const TEST_WEBHOOK_SECRET = 'test-only-github-webhook-secret';
export const TEST_HIDDEN_TESTS_KEY = Buffer.alloc(32, 11).toString('base64');

export function testEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    NODE_ENV: 'test',
    API_PORT: 0,
    DATABASE_URL: TEST_DB.appUrl,
    REDIS_URL: 'redis://localhost:6380',
    CORS_ORIGINS: [TEST_ORIGIN],
    JWT_SECRET: 'test-only-jwt-secret-with-more-than-32-chars',
    TRUST_PROXY_HOPS: 0,
    WEB_BASE_URL: TEST_ORIGIN,
    S3_ENDPOINT: 'http://localhost:9100',
    S3_REGION: 'auto',
    S3_BUCKET: 'hiremind-test',
    S3_ACCESS_KEY_ID: 'test',
    S3_SECRET_ACCESS_KEY: 'test-secret',
    S3_FORCE_PATH_STYLE: true,
    SMTP_HOST: 'localhost',
    SMTP_PORT: 1026,
    SMTP_SECURE: false,
    EMAIL_FROM: 'HireMind <no-reply@hiremind.test>',
    AI_MONTHLY_BUDGET_USD: 5,
    AI_DAILY_CALLS_PER_ORG: 50,
    CANDIDATE_AI_IMPORTS_PER_DAY: 100,
    CANDIDATE_AI_IMPORTS_PER_ACCOUNT_PER_DAY: 3,
    INTERNAL_API_SECRET: TEST_INTERNAL_SECRET,
    ORG_VOICE_MINUTES_PER_DAY: 60,
    RUNNER_MODE: 'fake',
    RUNNER_SHARED_SECRET: TEST_RUNNER_SECRET,
    GITHUB_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    HIDDEN_TESTS_KEY: TEST_HIDDEN_TESTS_KEY,
    ORG_CHALLENGE_GENERATIONS_PER_DAY: 50,
    // F6: el banco de la defensa se arma sin IA salvo en los tests que la piden ('ai'), para que
    // las entrevistas que llegan a DEFENSE no gasten la cuota diaria de IA de otros tests.
    DEFENSE_AI_SOURCE: 'fixture',
    REPORT_AI_SOURCE: 'fixture',
    // F8: cuotas por empresa holgadas (los tests de cuotas fijan las suyas) y demo encendido.
    ORG_INTERVIEWS_PER_DAY: 500,
    ORG_AI_MONTHLY_BUDGET_USD: 100,
    DEMO_ENABLED: true,
    DEMO_MAX_PER_IP_PER_DAY: 1000,
    DEMO_MAX_PER_DAY: 10_000,
    CAREERS_TURNSTILE_BYPASS: false,
    ...overrides,
  };
}

export interface TestApp {
  app: NestExpressApplication;
  baseUrl: string;
  db: DbService;
  env: ApiEnv;
  /** Dobles en memoria (por defecto) de almacenamiento, correo, cola e IA. */
  storage: StorageService;
  email: MemoryEmailService;
  /** Cola en proceso por defecto; `jobQueue` permite inyectar otra (Cloud Tasks con fetch falso). */
  queue: InlineJobQueue;
  ai: FakeAiService;
  github: FakeGitHubGateway;
  /** F4.6: OAuth de la App durante la instalación (códigos de un solo uso). */
  githubUserAuth: FakeGitHubUserAuth;
  runner: FakeRunner;
  close(): Promise<void>;
}

export interface TestAppOptions {
  env?: Partial<ApiEnv>;
  rateLimiter?: RateLimiter;
  storage?: StorageService;
  email?: EmailService;
  aiRequests?: AiRequestBuilders;
  googleOidc?: GoogleOidcClient;
  jobQueue?: JobQueue;
  cloudTasksVerifier?: CloudTasksTokenVerifier;
  /** Turnstile sin red (careers y demo). */
  turnstile?: TurnstileVerifier;
  /** fetch falso de "Usar mi foto de Google" (sin red). */
  googlePhotoFetch?: FetchLike;
}

/** Levanta la API real (mismo pipeline que main.ts) sobre la base de tests. */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const env = testEnv(options.env);
  const storage = options.storage ?? new MemoryStorageService();
  const memoryEmail = new MemoryEmailService();
  const queue = new InlineJobQueue({ baseDelayMs: 1 });
  const ai = new FakeAiService();
  const github = new FakeGitHubGateway();
  const runner = new FakeRunner();
  const githubUserAuth = new FakeGitHubUserAuth();
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register(env, {
        rateLimiter: options.rateLimiter ?? new NoopRateLimiter(),
        storage,
        email: options.email ?? memoryEmail,
        jobQueue: options.jobQueue ?? queue,
        aiService: ai,
        aiRequests: options.aiRequests ?? fakeAiRequests,
        github,
        githubUserAuth,
        testRunner: runner,
        ...(options.googleOidc === undefined ? {} : { googleOidc: options.googleOidc }),
        ...(options.cloudTasksVerifier === undefined
          ? {}
          : { cloudTasksVerifier: options.cloudTasksVerifier }),
        ...(options.turnstile === undefined ? {} : { turnstile: options.turnstile }),
        ...(options.googlePhotoFetch === undefined
          ? {}
          : { googlePhotoFetch: options.googlePhotoFetch }),
      }),
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureApp(app, env);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  // Como el AiService real, el doble registra cada llamada en AiCall (cuota y presupuesto).
  ai.recorder = app.get<AiCallRecorder>(AI_CALL_RECORDER);
  return {
    app,
    baseUrl: `http://127.0.0.1:${String(port)}`,
    db: app.get(DbService),
    env,
    storage,
    email: memoryEmail,
    queue,
    ai,
    github,
    githubUserAuth,
    runner,
    close: async () => {
      await queue.drain();
      await app.close();
    },
  };
}

export interface ParsedCookie {
  value: string;
  attributes: string[];
}

/** Cliente HTTP mínimo con jar de cookies (ignora Path: los tests llaman a la API sin el rewrite). */
export class HttpClient {
  readonly cookies = new Map<string, ParsedCookie>();

  constructor(
    private readonly baseUrl: string,
    private readonly origin: string | null = TEST_ORIGIN,
  ) {}

  async request(
    method: string,
    path: string,
    body?: unknown,
    raw?: string,
    form?: FormData,
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (this.origin !== null) headers.origin = this.origin;
    if (body !== undefined || raw !== undefined) headers['content-type'] = 'application/json';
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v.value}`).join('; ');
    if (cookie.length > 0) headers.cookie = cookie;
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      // Las redirecciones (p. ej. hacia Google) se inspeccionan, no se siguen.
      redirect: 'manual',
      ...(form !== undefined
        ? { body: form }
        : raw !== undefined
          ? { body: raw }
          : body !== undefined
            ? { body: JSON.stringify(body) }
            : {}),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = decodeURIComponent(pair.slice(eq + 1));
      const expired =
        value === '' ||
        attributes.some((a) => /^max-age=0$/i.test(a) || /^expires=thu, 01 jan 1970/i.test(a));
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, { value, attributes });
    }
    return res;
  }

  post(path: string, body?: unknown): Promise<Response> {
    return this.request('POST', path, body);
  }

  get(path: string): Promise<Response> {
    return this.request('GET', path);
  }

  patch(path: string, body?: unknown): Promise<Response> {
    return this.request('PATCH', path, body);
  }

  put(path: string, body?: unknown): Promise<Response> {
    return this.request('PUT', path, body);
  }

  delete(path: string): Promise<Response> {
    return this.request('DELETE', path);
  }

  /** multipart/form-data (fetch arma el boundary). */
  upload(path: string, form: FormData): Promise<Response> {
    return this.request('POST', path, undefined, undefined, form);
  }
}

export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}-${randomUUID()}@example.test`;
}

export const STRONG_PASSWORD = 'correct horse battery staple';

/** Registra una empresa nueva y devuelve el cliente ya autenticado como OWNER. */
export async function registerOrg(
  baseUrl: string,
  name = 'Acme',
): Promise<{ client: HttpClient; session: SessionResponse; email: string }> {
  const client = new HttpClient(baseUrl);
  const email = uniqueEmail('owner');
  const res = await client.post('/v1/auth/register', {
    email,
    password: STRONG_PASSWORD,
    name: 'Owner',
    organizationName: name,
  });
  if (res.status !== 201) throw new Error(`register failed: ${String(res.status)}`);
  return { client, session: (await res.json()) as SessionResponse, email };
}
