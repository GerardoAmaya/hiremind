import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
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
});

/** Limitador real solo para las claves de fallos por cuenta (simula IPs distintas). */
class LoginOnlyLimiter extends InMemoryRateLimiter {
  override hit(key: string, rule: { limit: number; windowSeconds: number }) {
    if (!key.startsWith('login-fail:'))
      return Promise.resolve({ allowed: true, retryAfterSeconds: 0 });
    return super.hit(key, rule);
  }
}
