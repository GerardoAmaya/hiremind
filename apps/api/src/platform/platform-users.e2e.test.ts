import {
  AUTH_COOKIES,
  errorResponseSchema,
  invitationResponseSchema,
  platformAuditListSchema,
  platformErrorResponseSchema,
  platformUserDetailSchema,
  platformUserListSchema,
  type SessionResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGoogleOidcClient, googleSubject } from '../test/fake-google.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
  uniqueEmail,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { setPlatformAdmin } from './admin-grant.cli.js';

const REASON = 'Abuse report #77: credential stuffing';
const CLIENT_ID = '1234567890-test.apps.googleusercontent.com';

interface Account {
  client: HttpClient;
  session: SessionResponse;
  email: string;
}

async function errorOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

/** Copia el refresh token del cliente en uno nuevo (para presentarlo después de suspender). */
function cloneRefresh(t: TestApp, from: HttpClient): HttpClient {
  const copy = new HttpClient(t.baseUrl);
  const refresh = from.cookies.get(AUTH_COOKIES.refresh);
  if (refresh === undefined) throw new Error('missing refresh cookie');
  copy.cookies.set(AUTH_COOKIES.refresh, refresh);
  return copy;
}

describe('platform admin · people (F8)', () => {
  let t: TestApp;
  let google: FakeGoogleOidcClient;
  let admin: Account;
  let otherAdmin: Account;
  let target: Account;
  let bystander: Account;

  const login = (email: string) =>
    new HttpClient(t.baseUrl).post('/v1/auth/login', { email, password: STRONG_PASSWORD });

  async function googleSignIn(email: string, query = ''): Promise<string> {
    const client = new HttpClient(t.baseUrl);
    const start = await client.get(`/v1/auth/google/start${query}`);
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const res = await client.get(
      `/v1/auth/google/callback?${new URLSearchParams({
        state,
        code: google.issueCode({ sub: googleSubject(), email }),
        scope: 'openid email profile',
      }).toString()}`,
    );
    return res.headers.get('location') ?? '';
  }

  beforeAll(async () => {
    google = new FakeGoogleOidcClient();
    t = await createTestApp({
      env: {
        PLATFORM_DATABASE_URL: TEST_DB.platformUrl,
        GOOGLE_CLIENT_ID: CLIENT_ID,
        GOOGLE_CLIENT_SECRET: 'test-google-secret',
      },
      googleOidc: google,
    });
    admin = await registerOrg(t.baseUrl, 'People HQ');
    await setPlatformAdmin(TEST_DB.migrationUrl, admin.email, true);
    otherAdmin = await registerOrg(t.baseUrl, 'Second HQ');
    await setPlatformAdmin(TEST_DB.migrationUrl, otherAdmin.email, true);
    target = await registerOrg(t.baseUrl, 'Suspect Co');
    bystander = await registerOrg(t.baseUrl, 'Bystander Co');
  });

  afterAll(async () => {
    await t.close();
  });

  it('answers 404 to a non-admin (and 401 without a session) on every people route', async () => {
    const id = target.session.user.id;
    const routes: [string, string, unknown?][] = [
      ['GET', '/v1/admin/users'],
      ['GET', `/v1/admin/users/${id}`],
      ['POST', `/v1/admin/users/${admin.session.user.id}/suspend`, { reason: REASON }],
      ['POST', `/v1/admin/users/${id}/reactivate`, { reason: REASON }],
    ];
    const anonymous = new HttpClient(t.baseUrl);
    for (const [method, path, body] of routes) {
      const res = await bystander.client.request(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(await errorOf(res)).toBe('not_found');
      expect((await anonymous.request(method, path, body)).status).toBe(401);
    }
    // Un OWNER no pudo suspender a nadie (tampoco a un admin).
    const detail = platformUserDetailSchema.parse(
      await (await admin.client.get(`/v1/admin/users/${admin.session.user.id}`)).json(),
    );
    expect(detail.user.status).toBe('ACTIVE');
  });

  it('lists accounts with memberships, auth methods and activity, never secrets', async () => {
    const res = await admin.client.get(`/v1/admin/users?q=${encodeURIComponent(target.email)}`);
    expect(res.status).toBe(200);
    const text = await res.text();
    const list = platformUserListSchema.parse(JSON.parse(text));
    expect(list.total).toBe(1);
    const [user] = list.items;
    expect(user).toMatchObject({
      id: target.session.user.id,
      email: target.email,
      isPlatformAdmin: false,
      status: 'ACTIVE',
      authMethods: { password: true, providers: [] },
    });
    expect(user?.lastActiveAt).not.toBeNull();
    expect(user?.activeSessions).toBeGreaterThanOrEqual(1);
    expect(user?.memberships).toEqual([
      expect.objectContaining({
        role: 'OWNER',
        organization: expect.objectContaining({ name: 'Suspect Co', isDemo: false }) as unknown,
      }),
    ]);
    expect(list.counts.total).toBeGreaterThanOrEqual(4);
    expect(list.counts.platformAdmins).toBeGreaterThanOrEqual(2);
    expect(text).not.toMatch(/passwordHash|tokenHash|\$argon2/);

    const admins = platformUserListSchema.parse(
      await (await admin.client.get('/v1/admin/users?platformAdmin=true&pageSize=50')).json(),
    );
    expect(admins.items.every((u) => u.isPlatformAdmin)).toBe(true);
    expect(admins.items.map((u) => u.id)).toEqual(
      expect.arrayContaining([admin.session.user.id, otherAdmin.session.user.id]),
    );

    // Lista blanca de la query y del parámetro.
    expect((await admin.client.get('/v1/admin/users?pageSize=500')).status).toBe(400);
    expect((await admin.client.get('/v1/admin/users?role=OWNER')).status).toBe(400);
    expect((await admin.client.get('/v1/admin/users?status=DELETED')).status).toBe(400);
    expect((await admin.client.get('/v1/admin/users/not-a-uuid')).status).toBe(404);
    expect(
      (await admin.client.get('/v1/admin/users/00000000-0000-4000-8000-000000000000')).status,
    ).toBe(404);
  });

  it('hides accounts that only belong to ephemeral demo orgs unless asked', async () => {
    const email = uniqueEmail('demo-visitor');
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const org = await pg.query<{ id: string }>(
        `INSERT INTO "Organization" (id, name, slug, "isDemo", "demoExpiresAt", "updatedAt")
         VALUES (gen_random_uuid(), 'Demo Co', 'demo-' || substr(md5(random()::text), 1, 8), true, now() + interval '1 hour', now())
         RETURNING id::text`,
      );
      const user = await pg.query<{ id: string }>(
        `INSERT INTO "User" (id, email, name, "updatedAt") VALUES (gen_random_uuid(), $1, 'Demo Visitor', now()) RETURNING id::text`,
        [email],
      );
      await pg.query(
        `INSERT INTO "Membership" (id, "organizationId", "userId", role) VALUES (gen_random_uuid(), $1, $2, 'OWNER')`,
        [org.rows[0]?.id, user.rows[0]?.id],
      );
    });
    const q = encodeURIComponent(email);
    const hidden = platformUserListSchema.parse(
      await (await admin.client.get(`/v1/admin/users?q=${q}`)).json(),
    );
    expect(hidden.total).toBe(0);
    const shown = platformUserListSchema.parse(
      await (await admin.client.get(`/v1/admin/users?q=${q}&includeDemo=true`)).json(),
    );
    expect(shown.items[0]?.memberships[0]?.organization.isDemo).toBe(true);
    // Sin contraseña: el espejo hasPassword lo mantiene el trigger.
    expect(shown.items[0]?.authMethods.password).toBe(false);
  });

  it('refuses invalid reasons, self-suspension and suspending another platform admin', async () => {
    const id = target.session.user.id;
    expect((await admin.client.post(`/v1/admin/users/${id}/suspend`, {})).status).toBe(400);
    expect(
      (await admin.client.post(`/v1/admin/users/${id}/suspend`, { reason: 'short' })).status,
    ).toBe(400);
    expect(
      (
        await admin.client.post(`/v1/admin/users/${id}/suspend`, {
          reason: '<script>alert(1)</script> spam',
        })
      ).status,
    ).toBe(400);
    expect(
      (await admin.client.post(`/v1/admin/users/${id}/suspend`, { reason: REASON, extra: 1 }))
        .status,
    ).toBe(400);

    const self = await admin.client.post(`/v1/admin/users/${admin.session.user.id}/suspend`, {
      reason: REASON,
    });
    expect(self.status).toBe(409);
    const peer = await admin.client.post(`/v1/admin/users/${otherAdmin.session.user.id}/suspend`, {
      reason: REASON,
    });
    expect(peer.status).toBe(409);
    expect((await otherAdmin.client.get('/v1/admin/overview')).status).toBe(200);
    expect(
      (await admin.client.post(`/v1/admin/users/${id}/reactivate`, { reason: REASON })).status,
    ).toBe(409);
  });

  it('suspension revokes sessions and blocks password, refresh, live access token, invites and Google; reactivation restores login', async () => {
    const id = target.session.user.id;
    const staleRefresh = cloneRefresh(t, target.client);
    // Invitación pendiente a otra empresa para la misma cuenta.
    const invite = await bystander.client.post(
      `/v1/orgs/${bystander.session.organization.id}/invitations`,
      { email: target.email, role: 'RECRUITER' },
    );
    expect(invite.status).toBe(201);
    const inviteToken = invitationResponseSchema.parse(await invite.json()).devOnlyToken ?? '';

    const suspended = await admin.client.post(`/v1/admin/users/${id}/suspend`, { reason: REASON });
    expect(suspended.status).toBe(200);
    const detail = platformUserDetailSchema.parse(await suspended.json());
    expect(detail.user.status).toBe('SUSPENDED');
    expect(detail.user.suspendedReason).toBe(REASON);
    expect(detail.user.activeSessions).toBe(0);
    expect(
      (await admin.client.post(`/v1/admin/users/${id}/suspend`, { reason: REASON })).status,
    ).toBe(409);

    // Todos sus refresh tokens quedaron revocados.
    const live = await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1 AND "revokedAt" IS NULL`, [id]),
    );
    expect(live.rowCount).toBe(0);

    // El access token aún vigente deja de servir en la siguiente petición.
    expect((await target.client.get('/v1/auth/me')).status).toBe(401);
    expect(
      (await target.client.get(`/v1/orgs/${target.session.organization.id}/candidates`)).status,
    ).toBe(401);
    // El refresh no rota (y no se toma como reuso).
    const refresh = await staleRefresh.post('/v1/auth/refresh');
    expect(refresh.status).toBe(401);
    // Contraseña correcta: 403 account_suspended; incorrecta: el error genérico de siempre.
    const blocked = await login(target.email);
    expect(blocked.status).toBe(403);
    expect(platformErrorResponseSchema.parse(await blocked.json()).error).toBe('account_suspended');
    const wrong = await new HttpClient(t.baseUrl).post('/v1/auth/login', {
      email: target.email,
      password: 'wrong password entirely',
    });
    expect(wrong.status).toBe(401);
    expect(errorResponseSchema.parse(await wrong.json()).error).toBe('invalid_credentials');
    // La invitación no la puede aceptar (ni con contraseña ni con Google) y sigue sin usar.
    const accept = await new HttpClient(t.baseUrl).post('/v1/invitations/accept', {
      token: inviteToken,
      name: 'Target',
      password: STRONG_PASSWORD,
    });
    expect(accept.status).toBe(403);
    expect(await googleSignIn(target.email, `?intent=invite&invite=${inviteToken}`)).toBe(
      '/login?error=google_suspended',
    );
    // Google con el correo verificado de la cuenta: tampoco entra (y no queda vinculada).
    expect(await googleSignIn(target.email, '?intent=login')).toBe('/login?error=google_suspended');
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const inv = await pg.query<{ acceptedAt: Date | null }>(
        `SELECT "acceptedAt" FROM "Invitation" WHERE "organizationId" = $1 AND email = $2`,
        [bystander.session.organization.id, target.email],
      );
      expect(inv.rows[0]?.acceptedAt).toBeNull();
      const links = await pg.query(`SELECT 1 FROM "OAuthIdentity" WHERE "userId" = $1`, [id]);
      expect(links.rowCount).toBe(0);
      const reuse = await pg.query(
        `SELECT 1 FROM "AuditLog" WHERE "actorId" = $1 AND action = 'auth.refresh_reuse_detected'`,
        [id],
      );
      expect(reuse.rowCount).toBe(0);
    });

    // Bitácora: detalle en la plataforma, entrada mínima en la empresa.
    const audit = platformAuditListSchema.parse(
      await (
        await admin.client.get(`/v1/admin/audit?userId=${id}&action=platform.user.suspended`)
      ).json(),
    );
    expect(audit.items).toHaveLength(1);
    expect(audit.items[0]).toMatchObject({
      reason: REASON,
      organization: null,
      actor: { id: admin.session.user.id },
      targetUser: { id, email: target.email },
      before: { status: 'ACTIVE' },
      after: { status: 'SUSPENDED' },
    });
    const orgAudit = await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(
        `SELECT "actorId"::text AS "actorId", "targetId" FROM "AuditLog"
         WHERE "organizationId" = $1 AND action = 'platform.user.suspended'`,
        [target.session.organization.id],
      ),
    );
    expect(orgAudit.rows).toEqual([{ actorId: admin.session.user.id, targetId: id }]);
    const filtered = platformUserListSchema.parse(
      await (await admin.client.get('/v1/admin/users?status=SUSPENDED&pageSize=50')).json(),
    );
    expect(filtered.items.map((u) => u.id)).toContain(id);
    expect(filtered.counts.suspended).toBeGreaterThanOrEqual(1);

    // Reactivar: vuelve a entrar con su contraseña.
    const back = await admin.client.post(`/v1/admin/users/${id}/reactivate`, { reason: REASON });
    expect(back.status).toBe(200);
    const after = platformUserDetailSchema.parse(await back.json());
    expect(after.user.status).toBe('ACTIVE');
    expect(after.user.suspendedReason).toBeNull();
    expect(after.platformAudit.map((e) => e.action)).toEqual([
      'platform.user.reactivated',
      'platform.user.suspended',
    ]);
    const restored = await login(target.email);
    expect(restored.status).toBe(200);
  });
});

describe('platform role (direct SQL): people policies', () => {
  it('reads accounts without secrets and cannot suspend admins or un-revoke sessions', async () => {
    await withPg(TEST_DB.platformUrl, async (pg) => {
      await expect(pg.query(`SELECT "passwordHash" FROM "User" LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(pg.query(`SELECT "tokenHash" FROM "RefreshToken" LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(pg.query(`SELECT "familyId" FROM "RefreshToken" LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(pg.query(`SELECT "subject" FROM "OAuthIdentity" LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(pg.query(`UPDATE "User" SET "name" = 'pwned'`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(pg.query(`UPDATE "User" SET "isPlatformAdmin" = true`)).rejects.toThrow(
        /permission denied/,
      );
      const admins = await pg.query(
        `UPDATE "User" SET "suspendedAt" = now(), "suspendedReason" = 'policy check'
         WHERE "isPlatformAdmin"`,
      );
      expect(admins.rowCount).toBe(0);
      const unrevoke = await pg.query(
        `UPDATE "RefreshToken" SET "revokedAt" = NULL WHERE "revokedAt" IS NOT NULL`,
      );
      expect(unrevoke.rowCount).toBe(0);
      await expect(pg.query(`DELETE FROM "RefreshToken"`)).rejects.toThrow(/permission denied/);
    });
  });
});
