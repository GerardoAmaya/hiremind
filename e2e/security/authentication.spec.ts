import { expect, test } from '@playwright/test';
import { PASSWORD, uniqueEmail } from '../support/helpers.js';
import { evidence, owasp } from './owasp.js';
import {
  accessClaims,
  apiClient,
  cookieFrom,
  expectNoLeak,
  registerOrg,
  setCookieHeaders,
  signJwt,
  type Org,
} from './support.js';

/** Autenticación y sesiones: tokens, rotación del refresh con detección de reuso, cookies, login. */
test.describe('authentication and sessions', () => {
  let org: Org;

  test.beforeAll(async () => {
    org = await registerOrg('auth');
  });

  /** Llama a /v1/auth/me y a una ruta de empresa con el access token dado (o sin ninguno). */
  async function statusWith(token: string | undefined): Promise<number[]> {
    const client = await apiClient({
      headers: token === undefined ? {} : { cookie: `hm_at=${token}` },
    });
    const codes = [
      (await client.get('/v1/auth/me')).status(),
      (await client.get(`/v1/orgs/${org.orgId}/jobs`)).status(),
    ];
    await client.dispose();
    return codes;
  }

  test(
    'protected routes reject missing, malformed, forged, `alg:none` and expired tokens',
    owasp('API2:2023', 'A07:2021'),
    async () => {
      const now = Math.floor(Date.now() / 1000);
      const cases: Record<string, string | undefined> = {
        missing: undefined,
        garbage: 'not-a-jwt',
        wrongSecret: signJwt(accessClaims(org), {
          secret: 'another-secret-of-at-least-32-chars!!',
        }),
        algNone: signJwt(accessClaims(org), { alg: 'none' }),
        expired: signJwt(accessClaims(org, { iat: now - 3600, exp: now - 60 })),
        wrongAudience: signJwt(accessClaims(org, { aud: 'hiremind-candidate' })),
        tamperedOrg: (() => {
          // Firma válida de otro payload pegada a un payload con otra empresa.
          const [h, , s] = signJwt(accessClaims(org)).split('.');
          const forged = Buffer.from(
            JSON.stringify(accessClaims(org, { org: '00000000-0000-4000-8000-000000000000' })),
          ).toString('base64url');
          return `${h ?? ''}.${forged}.${s ?? ''}`;
        })(),
      };
      for (const [name, token] of Object.entries(cases)) {
        const codes = await statusWith(token);
        expect(codes, name).toEqual([401, 401]);
      }
      // Control: un token bien firmado y vigente sí funciona (la prueba mide lo correcto).
      expect(await statusWith(signJwt(accessClaims(org)))).toEqual([200, 200]);
      evidence(`${String(Object.keys(cases).length)} bad tokens → 401; valid token → 200`);
    },
  );

  test(
    'refresh token rotation detects reuse and revokes the whole family',
    owasp('API2:2023', 'A07:2021'),
    async () => {
      const client = await apiClient();
      const refresh = (token: string) =>
        client.post('/v1/auth/refresh', { headers: { cookie: `hm_rt=${token}` } });

      const first = await refresh(org.refreshToken);
      expect(first.status()).toBe(200);
      const rotated = cookieFrom(setCookieHeaders(first.headersArray()), 'hm_rt');
      expect(rotated).not.toBe(org.refreshToken);

      // Reusar el refresh viejo (robado) revoca la familia: ni el viejo ni el nuevo sirven.
      const reuse = await refresh(org.refreshToken);
      expect(reuse.status()).toBe(401);
      const afterReuse = await refresh(rotated);
      expect(afterReuse.status()).toBe(401);
      evidence(
        `rotate 200 → reuse old ${String(reuse.status())} → new one ${String(afterReuse.status())}`,
      );
      await client.dispose();
    },
  );

  test(
    'login does not enumerate accounts and errors are generic',
    owasp('API2:2023', 'A07:2021'),
    async () => {
      const client = await apiClient();
      const wrongPassword = await client.post('/v1/auth/login', {
        data: { email: org.email, password: 'definitely-not-the-password' },
      });
      const unknownUser = await client.post('/v1/auth/login', {
        data: { email: uniqueEmail('nobody'), password: 'definitely-not-the-password' },
      });
      expect(wrongPassword.status()).toBe(401);
      expect(unknownUser.status()).toBe(401);
      expect(await wrongPassword.json()).toEqual(await unknownUser.json());
      expectNoLeak(await wrongPassword.text());
      await client.dispose();
    },
  );

  test('weak passwords are rejected at registration', owasp('A07:2021', 'API2:2023'), async () => {
    const client = await apiClient();
    const res = await client.post('/v1/auth/register', {
      data: {
        email: uniqueEmail('weak'),
        password: 'short',
        name: 'Weak Pass',
        organizationName: 'Weak Org',
      },
    });
    expect(res.status()).toBe(400);
    await client.dispose();
  });

  test(
    'session cookies are httpOnly + SameSite and the access token is short-lived',
    owasp('A02:2021', 'A07:2021', 'API2:2023'),
    async () => {
      const client = await apiClient();
      const res = await client.post('/v1/auth/login', {
        data: { email: org.email, password: PASSWORD },
      });
      expect(res.status()).toBe(200);
      const cookies = setCookieHeaders(res.headersArray());
      for (const name of ['hm_at', 'hm_rt']) {
        const header = cookies.find((c) => c.startsWith(`${name}=`)) ?? '';
        expect(header, name).toMatch(/HttpOnly/i);
        expect(header, name).toMatch(/SameSite=Lax/i);
      }
      // El refresh solo viaja a las rutas de auth (path acotado).
      expect(cookies.find((c) => c.startsWith('hm_rt=')) ?? '').toMatch(/Path=\/api\/v1\/auth/);
      const access = cookieFrom(cookies, 'hm_at');
      const payload = JSON.parse(
        Buffer.from(access.split('.')[1] ?? '', 'base64url').toString('utf8'),
      ) as { iat: number; exp: number };
      expect(payload.exp - payload.iat).toBeLessThanOrEqual(15 * 60);
      // Nunca se exponen hashes ni secretos en la sesión.
      expect(await res.text()).not.toMatch(/password|hash|argon/i);
      evidence(`access TTL ${String(payload.exp - payload.iat)}s; cookies HttpOnly, SameSite=Lax`);
      // `Secure` lo agrega la API en producción (NODE_ENV=production; aquí es http://localhost).
      await client.dispose();
    },
  );

  test(
    'candidate tokens cannot be used as recruiter sessions (separate audience)',
    owasp('API2:2023', 'A01:2021'),
    async () => {
      const now = Math.floor(Date.now() / 1000);
      const candidateLike = signJwt({
        sub: org.userId,
        org: org.orgId,
        lh: '0123456789abcdef',
        iss: 'hiremind-api',
        aud: 'hiremind-candidate',
        iat: now,
        exp: now + 600,
      });
      expect(await statusWith(candidateLike)).toEqual([401, 401]);
    },
  );
});
