import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  TEST_ORIGIN,
  type TestApp,
  uniqueEmail,
} from '../../test/test-app.js';
import { LOGIN_FAILURE_RULE, RATE_LIMITS } from './rate-limit.guard.js';
import { InMemoryRateLimiter } from './rate-limiter.js';

describe('rate limiting (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ rateLimiter: new InMemoryRateLimiter() });
  });

  afterAll(async () => {
    await t.close();
  });

  it('limits login attempts per IP with 429 and Retry-After', async () => {
    const client = new HttpClient(t.baseUrl);
    const statuses: number[] = [];
    for (let i = 0; i <= RATE_LIMITS.login.limit; i += 1) {
      const res = await client.post('/v1/auth/login', {
        email: uniqueEmail('spray'),
        password: 'wrong password 123',
      });
      statuses.push(res.status);
      if (res.status === 429) {
        expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
        expect(await res.json()).toEqual({ error: 'rate_limited', message: 'Too many requests' });
      }
    }
    expect(statuses.slice(0, RATE_LIMITS.login.limit).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it('locks an account after repeated failures, even from many IPs', async () => {
    // Sin límite por IP (simula IPs distintas): solo cuenta el bloqueo por cuenta.
    const locked = await createTestApp({ rateLimiter: new LoginOnlyLimiter() });
    try {
      const { email } = await registerOrg(locked.baseUrl);
      for (let i = 0; i < LOGIN_FAILURE_RULE.limit; i += 1) {
        const res = await new HttpClient(locked.baseUrl).post('/v1/auth/login', {
          email,
          password: 'wrong password 123',
        });
        expect(res.status).toBe(401);
      }
      // Ni la contraseña correcta entra mientras dura el bloqueo.
      const blocked = await new HttpClient(locked.baseUrl).post('/v1/auth/login', {
        email,
        password: STRONG_PASSWORD,
      });
      expect(blocked.status).toBe(429);
    } finally {
      await locked.close();
    }
  });

  describe('client IP behind Cloud Run and the web proxy', () => {
    const EDGE_SECRET = 'test-only-edge-proxy-secret-with-32-chars';
    let proxied: TestApp;

    beforeAll(async () => {
      proxied = await createTestApp({
        rateLimiter: new InMemoryRateLimiter(),
        env: { TRUST_PROXY_HOPS: 1, EDGE_PROXY_SECRET: EDGE_SECRET },
      });
    });

    afterAll(async () => {
      await proxied.close();
    });

    const login = (headers: Record<string, string>) =>
      fetch(`${proxied.baseUrl}/v1/auth/login`, {
        method: 'POST',
        headers: { origin: TEST_ORIGIN, 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ email: uniqueEmail('xff'), password: 'wrong password 123' }),
      });

    it('does not let a spoofed X-Forwarded-For change the rate-limit key', async () => {
      // La última entrada la pone Cloud Run (aquí, simulada); las anteriores las inventa el cliente.
      const statuses: number[] = [];
      for (let i = 0; i <= RATE_LIMITS.login.limit; i += 1) {
        const res = await login({ 'x-forwarded-for': `10.0.0.${i}, 203.0.113.50` });
        statuses.push(res.status);
      }
      expect(statuses.at(-1)).toBe(429);
    });

    it('keys on the forwarded client IP only with a valid edge secret', async () => {
      // Misma IP de salida de Vercel, clientes distintos: cada uno tiene su propio cupo.
      for (let i = 0; i <= RATE_LIMITS.login.limit; i += 1) {
        const res = await login({
          'x-hm-edge': EDGE_SECRET,
          'x-hm-client-ip': `198.51.100.${i}`,
          'x-forwarded-for': '76.76.21.9',
        });
        expect(res.status).toBe(401);
      }
      // Con un secreto falso la cabecera se ignora y todos comparten la IP de Vercel.
      const statuses: number[] = [];
      for (let i = 0; i <= RATE_LIMITS.login.limit; i += 1) {
        const res = await login({
          'x-hm-edge': 'not-the-secret',
          'x-hm-client-ip': `192.0.2.${i}`,
          'x-forwarded-for': '76.76.21.10',
        });
        statuses.push(res.status);
      }
      expect(statuses.at(-1)).toBe(429);
    });
  });
});

/** Limitador real solo para las claves de fallos por cuenta (simula IPs distintas). */
class LoginOnlyLimiter extends InMemoryRateLimiter {
  override hit(key: string, rule: { limit: number; windowSeconds: number }) {
    if (!key.startsWith('login-fail:'))
      return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
    return super.hit(key, rule);
  }
}
