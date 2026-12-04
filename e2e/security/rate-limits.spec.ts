import { randomBytes } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { uniqueEmail } from '../support/helpers.js';
import { evidence, owasp } from './owasp.js';
import { apiClient, expectNoLeak, registerOrg, uniqueIp } from './support.js';

/**
 * Límites de tasa y consumo de recursos: login (por IP y por cuenta), canje del magic link del
 * candidato, arranque del demo público y tareas de IA por empresa. Cada prueba usa su propia IP.
 */

/** Repite la petición hasta `limit` y comprueba que la siguiente es 429 con Retry-After. */
async function expectLimit(
  limit: number,
  send: (attempt: number) => Promise<APIResponse>,
): Promise<APIResponse> {
  for (let i = 0; i < limit; i += 1) {
    const res = await send(i);
    expect(res.status(), `attempt ${String(i + 1)}`).not.toBe(429);
  }
  const blocked = await send(limit);
  expect(blocked.status()).toBe(429);
  expect(Number(blocked.headers()['retry-after'])).toBeGreaterThan(0);
  expectNoLeak(await blocked.text());
  return blocked;
}

test.describe('rate limits and resource consumption', () => {
  test(
    'login is limited per IP (10/min) with 429 + Retry-After',
    owasp('API4:2023', 'A07:2021'),
    async () => {
      const client = await apiClient();
      const blocked = await expectLimit(10, () =>
        client.post('/v1/auth/login', {
          data: { email: uniqueEmail('brute'), password: 'wrong-password-123' },
        }),
      );
      evidence(
        `11th login → ${String(blocked.status())}, Retry-After ${blocked.headers()['retry-after'] ?? ''}s`,
      );
      await client.dispose();
    },
  );

  test(
    'failed logins lock the account even across rotating IPs (credential stuffing)',
    owasp('A07:2021', 'API2:2023', 'API4:2023'),
    async () => {
      const org = await registerOrg('lockout');
      // Cada intento desde una IP distinta: el límite por IP no aplica, el de la cuenta sí.
      let last = 0;
      for (let i = 0; i < 11; i += 1) {
        const client = await apiClient({ ip: uniqueIp() });
        const res = await client.post('/v1/auth/login', {
          data: { email: org.email, password: `wrong-password-${String(i)}` },
        });
        last = res.status();
        await client.dispose();
      }
      expect(last).toBe(429);
      evidence(`11 failures from 11 IPs → ${String(last)} (account lock 10/15min)`);
    },
  );

  test(
    'candidate magic-link exchange is limited (token brute force)',
    owasp('API4:2023', 'API6:2023', 'A07:2021'),
    async () => {
      const client = await apiClient();
      const blocked = await expectLimit(20, () =>
        client.post('/v1/candidate/sessions', {
          data: { token: randomBytes(32).toString('base64url') },
        }),
      );
      evidence(`21st exchange → ${String(blocked.status())}`);
      await client.dispose();
    },
  );

  test(
    'public demo start is limited per IP (5/h): protects the AI and the database',
    owasp('API4:2023', 'API6:2023', 'A04:2021'),
    async () => {
      test.setTimeout(120_000);
      const client = await apiClient();
      const blocked = await expectLimit(5, () =>
        client.post('/v1/demo/start', { data: { locale: 'es' } }),
      );
      evidence(`6th demo start → ${String(blocked.status())}`);
      await client.dispose();
    },
  );

  test(
    'AI-backed endpoints have per-organization quotas (job draft 20/h)',
    owasp('API4:2023', 'API6:2023'),
    async () => {
      const org = await registerOrg('ai-quota');
      // Cada intento sale de una IP distinta: el cupo es por empresa, no por IP.
      const blocked = await expectLimit(20, () =>
        org.client.post(`/v1/orgs/${org.orgId}/jobs/draft`, {
          headers: { 'x-hm-client-ip': uniqueIp() },
          data: { brief: 'Backend engineer para pagos con NestJS', language: 'es' },
        }),
      );
      evidence(`21st AI draft for the same org → ${String(blocked.status())}`);
    },
  );
});
