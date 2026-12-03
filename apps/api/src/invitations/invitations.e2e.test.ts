import {
  errorResponseSchema,
  invitationPreviewSchema,
  invitationResponseSchema,
  type SessionResponse,
  sessionResponseSchema,
} from '@hiremind/shared';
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

interface Invited {
  id: string;
  email: string;
  token: string;
}

describe('invitations (e2e)', () => {
  let t: TestApp;
  let owner: { client: HttpClient; session: SessionResponse };

  const invite = async (
    client: HttpClient,
    orgId: string,
    role: 'OWNER' | 'RECRUITER' = 'RECRUITER',
    email = uniqueEmail('invitee'),
  ): Promise<Invited> => {
    const res = await client.post(`/v1/orgs/${orgId}/invitations`, { email, role });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { devOnlyToken: string };
    const parsed = invitationResponseSchema.parse(body);
    return { id: parsed.id, email: parsed.email, token: body.devOnlyToken };
  };

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Inviting Org');
  });

  afterAll(async () => {
    await t.close();
  });

  it('OWNER creates an invitation; only the token hash is stored', async () => {
    const inv = await invite(owner.client, owner.session.organization.id);
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ tokenHash: string; expiresAt: Date }>(
        'SELECT "tokenHash", "expiresAt" FROM "Invitation" WHERE id = $1',
        [inv.id],
      );
      expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0]?.tokenHash).not.toContain(inv.token);
      const days = ((rows[0]?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.9);
      expect(days).toBeLessThanOrEqual(7);
    });
  });

  it('never exposes the token in production', async () => {
    const prod = await createTestApp({ env: { NODE_ENV: 'production' } });
    try {
      const { client, session } = await registerOrg(prod.baseUrl);
      const res = await client.post(`/v1/orgs/${session.organization.id}/invitations`, {
        email: uniqueEmail(),
        role: 'RECRUITER',
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).not.toHaveProperty('devOnlyToken');
      expect(Object.keys(body).sort()).toEqual(['email', 'expiresAt', 'id', 'role']);
    } finally {
      await prod.close();
    }
  });

  it('requires authentication', async () => {
    const res = await new HttpClient(t.baseUrl).post(
      `/v1/orgs/${owner.session.organization.id}/invitations`,
      { email: uniqueEmail(), role: 'RECRUITER' },
    );
    expect(res.status).toBe(401);
  });

  it('RECRUITER cannot invite (RBAC)', async () => {
    const inv = await invite(owner.client, owner.session.organization.id, 'RECRUITER');
    const recruiter = new HttpClient(t.baseUrl);
    const accepted = await recruiter.post('/v1/invitations/accept', {
      token: inv.token,
      name: 'Rita Recruiter',
      password: STRONG_PASSWORD,
    });
    expect(accepted.status).toBe(200);
    expect(sessionResponseSchema.parse(await accepted.json()).role).toBe('RECRUITER');

    const res = await recruiter.post(`/v1/orgs/${owner.session.organization.id}/invitations`, {
      email: uniqueEmail(),
      role: 'OWNER',
    });
    expect(res.status).toBe(403);
    expect(errorResponseSchema.parse(await res.json()).error).toBe('forbidden');
  });

  it('rejects extra fields and invalid roles', async () => {
    const path = `/v1/orgs/${owner.session.organization.id}/invitations`;
    const extra = await owner.client.post(path, {
      email: uniqueEmail(),
      role: 'RECRUITER',
      organizationId: owner.session.organization.id,
    });
    expect(extra.status).toBe(400);
    const badRole = await owner.client.post(path, { email: uniqueEmail(), role: 'ADMIN' });
    expect(badRole.status).toBe(400);
  });

  it('rejects inviting someone who is already a member', async () => {
    const res = await owner.client.post(`/v1/orgs/${owner.session.organization.id}/invitations`, {
      email: owner.session.user.email,
      role: 'RECRUITER',
    });
    expect(res.status).toBe(409);
  });

  it('preview shows org and role only for a valid token', async () => {
    const inv = await invite(owner.client, owner.session.organization.id);
    const res = await new HttpClient(t.baseUrl).get(`/v1/invitations/${inv.token}`);
    expect(res.status).toBe(200);
    expect(invitationPreviewSchema.parse(await res.json())).toEqual({
      email: inv.email,
      role: 'RECRUITER',
      organizationName: 'Inviting Org',
    });

    const unknown = await new HttpClient(t.baseUrl).get(`/v1/invitations/${'x'.repeat(43)}`);
    expect(unknown.status).toBe(404);
    const malformed = await new HttpClient(t.baseUrl).get('/v1/invitations/short');
    expect(malformed.status).toBe(404);
  });

  it('accept creates the account, membership and session; the token is single use', async () => {
    const inv = await invite(owner.client, owner.session.organization.id, 'OWNER');
    const client = new HttpClient(t.baseUrl);
    const res = await client.post('/v1/invitations/accept', {
      token: inv.token,
      name: 'Nina New',
      password: STRONG_PASSWORD,
    });
    expect(res.status).toBe(200);
    const session = sessionResponseSchema.parse(await res.json());
    expect(session.organization.id).toBe(owner.session.organization.id);
    expect(session.user.email).toBe(inv.email);
    expect(session.user.name).toBe('Nina New');
    expect(session.role).toBe('OWNER');
    expect((await client.get('/v1/auth/me')).status).toBe(200);

    const again = await new HttpClient(t.baseUrl).post('/v1/invitations/accept', {
      token: inv.token,
      name: 'Replay',
      password: STRONG_PASSWORD,
    });
    expect(again.status).toBe(404);
    expect((await new HttpClient(t.baseUrl).get(`/v1/invitations/${inv.token}`)).status).toBe(404);
  });

  it('rejects an expired invitation', async () => {
    const inv = await invite(owner.client, owner.session.organization.id);
    await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`UPDATE "Invitation" SET "expiresAt" = now() - interval '1 second' WHERE id = $1`, [
        inv.id,
      ]),
    );
    const res = await new HttpClient(t.baseUrl).post('/v1/invitations/accept', {
      token: inv.token,
      name: 'Late',
      password: STRONG_PASSWORD,
    });
    expect(res.status).toBe(404);
  });

  it('an existing user joins with their own password; a wrong one keeps the token usable', async () => {
    const other = await registerOrg(t.baseUrl, 'Other Org');
    const inv = await invite(
      owner.client,
      owner.session.organization.id,
      'RECRUITER',
      other.session.user.email,
    );

    const wrong = await new HttpClient(t.baseUrl).post('/v1/invitations/accept', {
      token: inv.token,
      name: 'Whoever',
      password: 'not the right password',
    });
    expect(wrong.status).toBe(401);

    const ok = await new HttpClient(t.baseUrl).post('/v1/invitations/accept', {
      token: inv.token,
      name: 'Ignored',
      password: STRONG_PASSWORD,
    });
    expect(ok.status).toBe(200);
    const session = sessionResponseSchema.parse(await ok.json());
    expect(session.user.id).toBe(other.session.user.id);
    expect(session.organization.id).toBe(owner.session.organization.id);
  });

  it('a new invitation for the same email replaces the pending one', async () => {
    const email = uniqueEmail('twice');
    const first = await invite(owner.client, owner.session.organization.id, 'RECRUITER', email);
    await invite(owner.client, owner.session.organization.id, 'RECRUITER', email);
    expect((await new HttpClient(t.baseUrl).get(`/v1/invitations/${first.token}`)).status).toBe(
      404,
    );
  });

  it('records invitation events in the audit log', async () => {
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ action: string }>(
        'SELECT DISTINCT action FROM "AuditLog" WHERE "organizationId" = $1',
        [owner.session.organization.id],
      );
      expect(rows.map((r) => r.action).sort()).toEqual([
        'invitation.accepted',
        'invitation.created',
        'organization.registered',
      ]);
    });
  });
});
