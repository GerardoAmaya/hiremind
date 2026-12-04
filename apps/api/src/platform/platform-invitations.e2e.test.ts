import {
  platformAuditListSchema,
  platformOrgDetailSchema,
  sessionResponseSchema,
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

const CLIENT_ID = '1234567890-test.apps.googleusercontent.com';

interface Account {
  client: HttpClient;
  session: SessionResponse;
  email: string;
}

async function errorOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

describe('platform admin · create orgs and invite people (F8)', () => {
  let t: TestApp;
  let google: FakeGoogleOidcClient;
  let admin: Account;
  let owner: Account;

  /** Token del último correo de invitación enviado a `to` (el link /invite/<token>). */
  function tokenFor(to: string): string {
    const mail = t.email.sent.filter((m) => m.to === to).at(-1);
    const match = /\/invite\/([A-Za-z0-9_-]{43})/.exec(mail?.text ?? '');
    if (match?.[1] === undefined) throw new Error(`no invitation email for ${to}`);
    return match[1];
  }

  const accept = (token: string, name = 'Invited Person') =>
    new HttpClient(t.baseUrl).post('/v1/invitations/accept', {
      token,
      name,
      password: STRONG_PASSWORD,
    });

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
    admin = await registerOrg(t.baseUrl, 'Invites HQ');
    await setPlatformAdmin(TEST_DB.migrationUrl, admin.email, true);
    owner = await registerOrg(t.baseUrl, 'Regular Co');
  });

  afterAll(async () => {
    await t.close();
  });

  it('answers 404 to a non-admin (and 401 without a session)', async () => {
    const orgId = owner.session.organization.id;
    const routes: [string, unknown][] = [
      [
        '/v1/admin/orgs',
        { organizationName: 'Sneaky', owner: { name: 'X', email: uniqueEmail('x') } },
      ],
      [
        `/v1/admin/orgs/${orgId}/invitations`,
        { name: 'X', email: uniqueEmail('x'), role: 'OWNER' },
      ],
    ];
    const anonymous = new HttpClient(t.baseUrl);
    for (const [path, body] of routes) {
      const res = await owner.client.post(path, body);
      expect(res.status, path).toBe(404);
      expect(await errorOf(res)).toBe('not_found');
      expect((await anonymous.post(path, body)).status).toBe(401);
    }
    const none = await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`SELECT 1 FROM "Organization" WHERE name = 'Sneaky'`),
    );
    expect(none.rowCount).toBe(0);
  });

  it('validates the body with a whitelist', async () => {
    const bad: unknown[] = [
      {},
      { organizationName: 'A', owner: { name: 'Ana', email: uniqueEmail('a') } },
      { organizationName: 'Valid Co', owner: { name: 'Ana', email: 'not-an-email' } },
      { organizationName: 'Valid Co', owner: { name: 'Ana', email: uniqueEmail('a'), role: 'X' } },
      {
        organizationName: 'Valid Co',
        owner: { name: 'Ana', email: uniqueEmail('a') },
        isDemo: true,
      },
      {
        organizationName: 'Valid Co',
        owner: { name: 'Ana', email: uniqueEmail('a'), locale: 'fr' },
      },
    ];
    for (const body of bad) {
      expect((await admin.client.post('/v1/admin/orgs', body)).status).toBe(400);
    }
    const orgId = owner.session.organization.id;
    expect(
      (
        await admin.client.post(`/v1/admin/orgs/${orgId}/invitations`, {
          name: 'Ana',
          email: uniqueEmail('a'),
          role: 'ADMIN',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin.client.post('/v1/admin/orgs/not-a-uuid/invitations', {
          name: 'Ana',
          email: uniqueEmail('a'),
          role: 'OWNER',
        })
      ).status,
    ).toBe(404);
  });

  it('creates an org with an OWNER invitation; the person accepts with a password', async () => {
    const email = uniqueEmail('new-owner');
    const res = await admin.client.post('/v1/admin/orgs', {
      organizationName: 'Fresh Start Co',
      owner: { name: 'Olga Owner', email, locale: 'en' },
    });
    expect(res.status).toBe(201);
    const detail = platformOrgDetailSchema.parse(await res.json());
    expect(detail.organization).toMatchObject({
      name: 'Fresh Start Co',
      members: 0,
      isDemo: false,
    });
    expect(detail.pendingInvitations).toEqual([
      expect.objectContaining({ email, role: 'OWNER', status: 'PENDING' }),
    ]);
    const mail = t.email.sent.filter((m) => m.to === email).at(-1);
    expect(mail?.subject).toContain('Fresh Start Co');
    expect(mail?.text).toContain('Hi Olga Owner,');

    // Sin cuenta ni sesión creadas por el panel.
    const before = await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`SELECT 1 FROM "User" WHERE email = $1`, [email]),
    );
    expect(before.rowCount).toBe(0);

    const token = tokenFor(email);
    const accepted = await accept(token, 'Olga Owner');
    expect(accepted.status).toBe(200);
    const session = sessionResponseSchema.parse(await accepted.json());
    expect(session.organization.id).toBe(detail.organization.id);
    expect(session.role).toBe('OWNER');

    // Bitácora: plataforma y empresa, sin el token.
    const audit = platformAuditListSchema.parse(
      await (await admin.client.get(`/v1/admin/audit?orgId=${detail.organization.id}`)).json(),
    );
    expect(audit.items.map((e) => e.action).sort()).toEqual([
      'platform.invitation.created',
      'platform.org.created',
    ]);
    expect(audit.items.every((e) => e.actor?.id === admin.session.user.id)).toBe(true);
    const rows = await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query<{ action: string; after: unknown }>(
        `SELECT action, "after" FROM "AuditLog" WHERE "organizationId" = $1 AND action LIKE 'platform.%'
         UNION ALL SELECT action, "after" FROM "PlatformAuditLog" WHERE "organizationId" = $1`,
        [detail.organization.id],
      ),
    );
    expect(rows.rows.length).toBe(4);
    expect(JSON.stringify(rows.rows)).not.toContain(token);

    const after = platformOrgDetailSchema.parse(
      await (await admin.client.get(`/v1/admin/orgs/${detail.organization.id}`)).json(),
    );
    expect(after.organization.members).toBe(1);
    expect(after.pendingInvitations).toEqual([]);
  });

  it('an existing account joins the new org as OWNER (with its own password)', async () => {
    const existing = await registerOrg(t.baseUrl, 'Old Home');
    const res = await admin.client.post('/v1/admin/orgs', {
      organizationName: 'Second Home',
      owner: { name: 'Existing', email: existing.email },
    });
    expect(res.status).toBe(201);
    const orgId = platformOrgDetailSchema.parse(await res.json()).organization.id;
    const accepted = await accept(tokenFor(existing.email));
    expect(accepted.status).toBe(200);
    const session = sessionResponseSchema.parse(await accepted.json());
    expect(session.organization.id).toBe(orgId);
    expect(session.role).toBe('OWNER');
    expect(session.user.id).toBe(existing.session.user.id);
  });

  it('a new person can accept the OWNER invitation with Google', async () => {
    const email = uniqueEmail('google-owner');
    const res = await admin.client.post('/v1/admin/orgs', {
      organizationName: 'Google Co',
      owner: { name: 'Gina', email },
    });
    const orgId = platformOrgDetailSchema.parse(await res.json()).organization.id;
    const client = new HttpClient(t.baseUrl);
    const start = await client.get(`/v1/auth/google/start?intent=invite&invite=${tokenFor(email)}`);
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const back = await client.get(
      `/v1/auth/google/callback?${new URLSearchParams({
        state,
        code: google.issueCode({ sub: googleSubject(), email, name: 'Gina' }),
        scope: 'openid email profile',
      }).toString()}`,
    );
    expect(back.headers.get('location')).toBe('/app');
    const me = sessionResponseSchema.parse(await (await client.get('/v1/auth/me')).json());
    expect(me.organization.id).toBe(orgId);
    expect(me.role).toBe('OWNER');
  });

  it('invites to an existing org (RECRUITER), resends replacing the old link, refuses members, demo and suspended orgs', async () => {
    const orgId = owner.session.organization.id;
    const email = uniqueEmail('recruiter');
    const body = { name: 'Rita', email, role: 'RECRUITER', locale: 'es' };
    const first = await admin.client.post(`/v1/admin/orgs/${orgId}/invitations`, body);
    expect(first.status).toBe(201);
    const oldToken = tokenFor(email);
    expect(t.email.sent.filter((m) => m.to === email).at(-1)?.text).toContain('Hola Rita:');
    // Reenviar = invitar de nuevo: el link anterior deja de servir.
    const again = await admin.client.post(`/v1/admin/orgs/${orgId}/invitations`, body);
    expect(again.status).toBe(201);
    const pending = platformOrgDetailSchema.parse(await again.json()).pendingInvitations;
    expect(pending.filter((i) => i.email === email)).toHaveLength(1);
    const newToken = tokenFor(email);
    expect(newToken).not.toBe(oldToken);
    expect((await new HttpClient(t.baseUrl).get(`/v1/invitations/${oldToken}`)).status).toBe(404);

    const accepted = await accept(newToken, 'Rita');
    const session = sessionResponseSchema.parse(await accepted.json());
    expect(session.organization.id).toBe(orgId);
    expect(session.role).toBe('RECRUITER');

    const member = await admin.client.post(`/v1/admin/orgs/${orgId}/invitations`, body);
    expect(member.status).toBe(409);

    const demoId = await withPg(TEST_DB.migrationUrl, async (pg) => {
      const org = await pg.query<{ id: string }>(
        `INSERT INTO "Organization" (id, name, slug, "isDemo", "demoExpiresAt", "updatedAt")
         VALUES (gen_random_uuid(), 'Demo Invite', 'demo-inv-' || substr(md5(random()::text), 1, 8), true, now() + interval '1 hour', now())
         RETURNING id::text`,
      );
      return org.rows[0]?.id ?? '';
    });
    const demo = await admin.client.post(`/v1/admin/orgs/${demoId}/invitations`, {
      ...body,
      email: uniqueEmail('demo'),
    });
    expect(demo.status).toBe(403);
    expect(await errorOf(demo)).toBe('demo_feature_disabled');

    const target = await registerOrg(t.baseUrl, 'Suspended Invites');
    const targetId = target.session.organization.id;
    await admin.client.post(`/v1/admin/orgs/${targetId}/suspend`, {
      reason: 'Suspended for invitation test',
    });
    const suspended = await admin.client.post(`/v1/admin/orgs/${targetId}/invitations`, {
      ...body,
      email: uniqueEmail('susp'),
    });
    expect(suspended.status).toBe(409);
    expect(
      (
        await admin.client.post('/v1/admin/orgs/00000000-0000-4000-8000-000000000000/invitations', {
          ...body,
          email: uniqueEmail('ghost'),
        })
      ).status,
    ).toBe(404);
  });
});

describe('platform role (direct SQL): org and invitation policies', () => {
  it('cannot read token hashes, create demo orgs or invite into a demo org', async () => {
    await withPg(TEST_DB.platformUrl, async (pg) => {
      await expect(pg.query(`SELECT "tokenHash" FROM "Invitation" LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        pg.query(
          `INSERT INTO "Organization" (id, name, slug, "isDemo", "updatedAt") VALUES (gen_random_uuid(), 'x', 'x-demo-sql', true, now())`,
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(pg.query(`UPDATE "Invitation" SET "acceptedAt" = now()`)).rejects.toThrow(
        /permission denied/,
      );
      const demo = await pg.query<{ id: string }>(
        `SELECT id::text FROM "Organization" WHERE "isDemo" LIMIT 1`,
      );
      const demoId = demo.rows[0]?.id;
      if (demoId !== undefined) {
        await expect(
          pg.query(
            `INSERT INTO "Invitation" (id, "organizationId", email, role, "tokenHash", "expiresAt")
             VALUES (gen_random_uuid(), $1, 'sql@example.test', 'OWNER', md5(random()::text), now() + interval '1 day')`,
            [demoId],
          ),
        ).rejects.toThrow(/row-level security/);
      }
    });
  });
});
