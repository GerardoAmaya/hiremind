import { AUTH_COOKIES, errorResponseSchema, sessionResponseSchema } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
  uniqueEmail,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { hashToken } from './token.service.js';

describe('auth (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  describe('register', () => {
    it('creates org, owner and session with hardened cookies', async () => {
      const client = new HttpClient(t.baseUrl);
      const email = uniqueEmail();
      const res = await client.post('/v1/auth/register', {
        email: email.toUpperCase(),
        password: STRONG_PASSWORD,
        name: 'Ada',
        organizationName: 'Ácme Labs',
        locale: 'en',
      });
      expect(res.status).toBe(201);
      const session = sessionResponseSchema.parse(await res.json());
      expect(session.role).toBe('OWNER');
      expect(session.user.email).toBe(email);
      expect(session.user.locale).toBe('en');
      expect(session.organization.slug).toMatch(/^acme-labs-[0-9a-f]{6}$/);

      const access = client.cookies.get(AUTH_COOKIES.access);
      const refresh = client.cookies.get(AUTH_COOKIES.refresh);
      expect(access?.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/']),
      );
      expect(refresh?.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/auth']),
      );
      // Fuera de producción no se marca Secure (http://localhost).
      expect(access?.attributes).not.toContain('Secure');
    });

    it('stores only an Argon2id hash and a SHA-256 of the refresh token', async () => {
      const { client, session } = await registerOrg(t.baseUrl);
      const refresh = client.cookies.get(AUTH_COOKIES.refresh)?.value ?? '';
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const user = await pg.query<{ passwordHash: string }>(
          'SELECT "passwordHash" FROM "User" WHERE id = $1',
          [session.user.id],
        );
        expect(user.rows[0]?.passwordHash).toMatch(/^\$argon2id\$/);
        const tokens = await pg.query<{ tokenHash: string }>(
          'SELECT "tokenHash" FROM "RefreshToken" WHERE "userId" = $1',
          [session.user.id],
        );
        expect(tokens.rows.map((r) => r.tokenHash)).toEqual([hashToken(refresh)]);
      });
    });

    it('returns 409 for an existing email', async () => {
      const { email } = await registerOrg(t.baseUrl);
      const res = await new HttpClient(t.baseUrl).post('/v1/auth/register', {
        email,
        password: STRONG_PASSWORD,
        name: 'Other',
        organizationName: 'Other Org',
      });
      expect(res.status).toBe(409);
      expect(errorResponseSchema.parse(await res.json()).error).toBe('conflict');
    });

    it('rejects extra fields (strict whitelist) and weak passwords', async () => {
      const client = new HttpClient(t.baseUrl);
      const extra = await client.post('/v1/auth/register', {
        email: uniqueEmail(),
        password: STRONG_PASSWORD,
        name: 'Mallory',
        organizationName: 'Evil Corp',
        role: 'OWNER',
        organizationId: '00000000-0000-0000-0000-000000000000',
      });
      expect(extra.status).toBe(400);
      expect(errorResponseSchema.parse(await extra.json()).error).toBe('bad_request');

      const weak = await client.post('/v1/auth/register', {
        email: uniqueEmail(),
        password: 'short',
        name: 'Weak',
        organizationName: 'Weak Org',
      });
      expect(weak.status).toBe(400);
      expect(client.cookies.size).toBe(0);
    });
  });

  describe('login', () => {
    it('logs in and /me returns the session', async () => {
      const { email, session } = await registerOrg(t.baseUrl);
      const client = new HttpClient(t.baseUrl);
      const res = await client.post('/v1/auth/login', { email, password: STRONG_PASSWORD });
      expect(res.status).toBe(200);
      expect(sessionResponseSchema.parse(await res.json())).toEqual(session);

      const me = await client.get('/v1/auth/me');
      expect(me.status).toBe(200);
      expect(sessionResponseSchema.parse(await me.json())).toEqual(session);
    });

    it('answers wrong password and unknown email identically', async () => {
      const { email } = await registerOrg(t.baseUrl);
      const wrong = await new HttpClient(t.baseUrl).post('/v1/auth/login', {
        email,
        password: 'wrong password 123',
      });
      const unknown = await new HttpClient(t.baseUrl).post('/v1/auth/login', {
        email: uniqueEmail('ghost'),
        password: 'wrong password 123',
      });
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(await wrong.json()).toEqual(await unknown.json());
    });

    it('rejects extra fields', async () => {
      const res = await new HttpClient(t.baseUrl).post('/v1/auth/login', {
        email: uniqueEmail(),
        password: STRONG_PASSWORD,
        remember: true,
      });
      expect(res.status).toBe(400);
    });
  });

  describe('me', () => {
    it('requires a valid access token', async () => {
      const anonymous = await new HttpClient(t.baseUrl).get('/v1/auth/me');
      expect(anonymous.status).toBe(401);

      const forged = new HttpClient(t.baseUrl);
      forged.cookies.set(AUTH_COOKIES.access, {
        value: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.',
        attributes: [],
      });
      expect((await forged.get('/v1/auth/me')).status).toBe(401);
    });

    it('rejects a token signed with another secret', async () => {
      const other = await createTestApp({
        env: { JWT_SECRET: 'a-completely-different-secret-of-32+chars' },
      });
      try {
        const { client } = await registerOrg(other.baseUrl);
        const stolen = new HttpClient(t.baseUrl);
        stolen.cookies.set(
          AUTH_COOKIES.access,
          client.cookies.get(AUTH_COOKIES.access) ?? {
            value: '',
            attributes: [],
          },
        );
        expect((await stolen.get('/v1/auth/me')).status).toBe(401);
      } finally {
        await other.close();
      }
    });
  });

  describe('refresh rotation', () => {
    it('rotates the refresh token on every use and links the chain', async () => {
      const { client, session } = await registerOrg(t.baseUrl);
      const first = client.cookies.get(AUTH_COOKIES.refresh)?.value;
      const res = await client.post('/v1/auth/refresh');
      expect(res.status).toBe(200);
      expect(sessionResponseSchema.parse(await res.json())).toEqual(session);
      const second = client.cookies.get(AUTH_COOKIES.refresh)?.value;
      expect(second).toBeDefined();
      expect(second).not.toBe(first);

      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const rows = await pg.query<{
          tokenHash: string;
          revokedAt: Date | null;
          replacedById: string | null;
          familyId: string;
          id: string;
        }>('SELECT * FROM "RefreshToken" WHERE "userId" = $1 ORDER BY "createdAt"', [
          session.user.id,
        ]);
        const [old, current] = rows.rows;
        expect(old?.tokenHash).toBe(hashToken(first ?? ''));
        expect(old?.revokedAt).not.toBeNull();
        expect(old?.replacedById).toBe(current?.id);
        expect(current?.familyId).toBe(old?.familyId);
        expect(current?.revokedAt).toBeNull();
      });
    });

    it('detects reuse of a rotated token and revokes the whole family', async () => {
      const { client, session } = await registerOrg(t.baseUrl);
      const stolen = client.cookies.get(AUTH_COOKIES.refresh);
      expect((await client.post('/v1/auth/refresh')).status).toBe(200);

      // El atacante presenta el token viejo (ya rotado).
      const attacker = new HttpClient(t.baseUrl);
      if (stolen) attacker.cookies.set(AUTH_COOKIES.refresh, stolen);
      const reuse = await attacker.post('/v1/auth/refresh');
      expect(reuse.status).toBe(401);
      expect(attacker.cookies.has(AUTH_COOKIES.refresh)).toBe(false);

      // El usuario legítimo también pierde la sesión: toda la familia quedó revocada.
      const legit = await client.post('/v1/auth/refresh');
      expect(legit.status).toBe(401);

      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const active = await pg.query(
          'SELECT 1 FROM "RefreshToken" WHERE "userId" = $1 AND "revokedAt" IS NULL',
          [session.user.id],
        );
        expect(active.rowCount).toBe(0);
        const audit = await pg.query(
          'SELECT 1 FROM "AuditLog" WHERE "organizationId" = $1 AND action = $2',
          [session.organization.id, 'auth.refresh_reuse_detected'],
        );
        // Uno por el atacante y otro por el usuario legítimo con su token ya revocado.
        expect(audit.rowCount).toBe(2);
      });
    });

    it('lets only one of two concurrent refreshes win', async () => {
      const { client } = await registerOrg(t.baseUrl);
      const token = client.cookies.get(AUTH_COOKIES.refresh);
      const a = new HttpClient(t.baseUrl);
      const b = new HttpClient(t.baseUrl);
      if (token) {
        a.cookies.set(AUTH_COOKIES.refresh, token);
        b.cookies.set(AUTH_COOKIES.refresh, token);
      }
      const statuses = (await Promise.all([a.post('/v1/auth/refresh'), b.post('/v1/auth/refresh')]))
        .map((r) => r.status)
        .sort();
      expect(statuses).toContain(401);
      expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(1);
    });

    it('rejects missing, malformed and unknown tokens', async () => {
      expect((await new HttpClient(t.baseUrl).post('/v1/auth/refresh')).status).toBe(401);
      const junk = new HttpClient(t.baseUrl);
      junk.cookies.set(AUTH_COOKIES.refresh, { value: "' OR 1=1 --", attributes: [] });
      expect((await junk.post('/v1/auth/refresh')).status).toBe(401);
      const unknown = new HttpClient(t.baseUrl);
      unknown.cookies.set(AUTH_COOKIES.refresh, { value: 'A'.repeat(43), attributes: [] });
      expect((await unknown.post('/v1/auth/refresh')).status).toBe(401);
    });

    it('rejects an expired refresh token', async () => {
      const { client, session } = await registerOrg(t.baseUrl);
      await withPg(TEST_DB.migrationUrl, (pg) =>
        pg.query(
          `UPDATE "RefreshToken" SET "expiresAt" = now() - interval '1 second' WHERE "userId" = $1`,
          [session.user.id],
        ),
      );
      expect((await client.post('/v1/auth/refresh')).status).toBe(401);
    });
  });

  describe('logout', () => {
    it('revokes the family and clears cookies', async () => {
      const { client, session } = await registerOrg(t.baseUrl);
      const token = client.cookies.get(AUTH_COOKIES.refresh);
      const res = await client.post('/v1/auth/logout');
      expect(res.status).toBe(204);
      expect(client.cookies.size).toBe(0);

      const replay = new HttpClient(t.baseUrl);
      if (token) replay.cookies.set(AUTH_COOKIES.refresh, token);
      expect((await replay.post('/v1/auth/refresh')).status).toBe(401);

      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const active = await pg.query(
          'SELECT 1 FROM "RefreshToken" WHERE "userId" = $1 AND "revokedAt" IS NULL',
          [session.user.id],
        );
        expect(active.rowCount).toBe(0);
      });
    });

    it('is idempotent without a session', async () => {
      expect((await new HttpClient(t.baseUrl).post('/v1/auth/logout')).status).toBe(204);
    });
  });
});
