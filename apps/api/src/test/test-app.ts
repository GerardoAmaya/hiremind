import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { ApiEnv, SessionResponse } from '@hiremind/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { configureApp } from '../bootstrap.js';
import { NoopRateLimiter, type RateLimiter } from '../common/rate-limit/rate-limiter.js';
import { DbService } from '../db/db.service.js';
import { TEST_DB } from './test-db.js';

export const TEST_ORIGIN = 'http://localhost:3000';

export function testEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    NODE_ENV: 'test',
    API_PORT: 0,
    DATABASE_URL: TEST_DB.appUrl,
    REDIS_URL: 'redis://localhost:6380',
    CORS_ORIGINS: [TEST_ORIGIN],
    JWT_SECRET: 'test-only-jwt-secret-with-more-than-32-chars',
    TRUST_PROXY_HOPS: 0,
    ...overrides,
  };
}

export interface TestApp {
  app: NestExpressApplication;
  baseUrl: string;
  db: DbService;
  env: ApiEnv;
  close(): Promise<void>;
}

/** Levanta la API real (mismo pipeline que main.ts) sobre la base de tests. */
export async function createTestApp(
  options: { env?: Partial<ApiEnv>; rateLimiter?: RateLimiter } = {},
): Promise<TestApp> {
  const env = testEnv(options.env);
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register(env, { rateLimiter: options.rateLimiter ?? new NoopRateLimiter() }),
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureApp(app, env);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return {
    app,
    baseUrl: `http://127.0.0.1:${String(port)}`,
    db: app.get(DbService),
    env,
    close: () => app.close(),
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

  async request(method: string, path: string, body?: unknown, raw?: string): Promise<Response> {
    const headers: Record<string, string> = {};
    if (this.origin !== null) headers.origin = this.origin;
    if (body !== undefined || raw !== undefined) headers['content-type'] = 'application/json';
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v.value}`).join('; ');
    if (cookie.length > 0) headers.cookie = cookie;
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(raw !== undefined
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
