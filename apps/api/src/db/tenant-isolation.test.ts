import { randomUUID } from 'node:crypto';
import { AUTH_COOKIES, type SessionResponse } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../auth/token.service.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  type TestApp,
  uniqueEmail,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { tenantStorage } from './tenant-context.js';
import { TenantContextError, TenantViolationError } from './tenant-extension.js';

/** Criterio de F1: la empresa A nunca lee ni escribe datos de la empresa B. */
describe('tenant isolation', () => {
  let t: TestApp;
  let a: { client: HttpClient; session: SessionResponse };
  let b: { client: HttpClient; session: SessionResponse };

  const asOrg = <T>(session: SessionResponse, fn: () => Promise<T>) =>
    tenantStorage.run({ orgId: session.organization.id, userId: session.user.id }, fn);

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerOrg(t.baseUrl, 'Org A');
    b = await registerOrg(t.baseUrl, 'Org B');
    // B tiene una invitación pendiente que A no debe poder ver ni tocar.
    const res = await b.client.post(`/v1/orgs/${b.session.organization.id}/invitations`, {
      email: uniqueEmail('b-invitee'),
      role: 'RECRUITER',
    });
    expect(res.status).toBe(201);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('through the Prisma extension', () => {
    it('reads only the current org, even when asking for the other one explicitly', async () => {
      const result = await asOrg(a.session, () =>
        t.db.tenant(async (tx) => ({
          all: await tx.membership.findMany(),
          explicitB: await tx.membership.findMany({
            where: { organizationId: b.session.organization.id },
          }),
          orFilter: await tx.membership.findMany({
            where: { OR: [{ organizationId: b.session.organization.id }, { role: 'OWNER' }] },
          }),
          orgB: await tx.organization.findUnique({ where: { id: b.session.organization.id } }),
          invitationsB: await tx.invitation.count({
            where: { organizationId: b.session.organization.id },
          }),
          audit: await tx.auditLog.findMany(),
        })),
      );
      expect(result.all.map((m) => m.organizationId)).toEqual([a.session.organization.id]);
      expect(result.explicitB).toEqual([]);
      expect(result.orFilter.every((m) => m.organizationId === a.session.organization.id)).toBe(
        true,
      );
      expect(result.orgB).toBeNull();
      expect(result.invitationsB).toBe(0);
      expect(result.audit.every((l) => l.organizationId === a.session.organization.id)).toBe(true);
    });

    it('rejects writes that target another org', async () => {
      await expect(
        asOrg(a.session, () =>
          t.db.tenant((tx) =>
            tx.invitation.create({
              data: {
                organizationId: b.session.organization.id,
                email: uniqueEmail(),
                role: 'OWNER',
                tokenHash: hashToken(randomUUID()),
                expiresAt: new Date(Date.now() + 60_000),
              },
            }),
          ),
        ),
      ).rejects.toBeInstanceOf(TenantViolationError);

      await expect(
        asOrg(a.session, () =>
          t.db.tenant((tx) =>
            tx.membership.updateMany({ data: { organizationId: b.session.organization.id } }),
          ),
        ),
      ).rejects.toBeInstanceOf(TenantViolationError);
    });

    it('bulk updates and deletes never reach the other org', async () => {
      const deleted = await asOrg(a.session, () =>
        t.db.tenant((tx) =>
          tx.invitation.deleteMany({ where: { organizationId: b.session.organization.id } }),
        ),
      );
      expect(deleted.count).toBe(0);
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const { rowCount } = await pg.query(
          'SELECT 1 FROM "Invitation" WHERE "organizationId" = $1',
          [b.session.organization.id],
        );
        expect(rowCount).toBe(1);
      });
    });

    it('fails closed without a tenant context', async () => {
      await expect(t.db.client.membership.findMany()).rejects.toBeInstanceOf(TenantContextError);
      await expect(t.db.tenant((tx) => tx.membership.findMany())).rejects.toBeInstanceOf(
        TenantContextError,
      );
    });

    it('relies on RLS for relations the extension does not see', async () => {
      // A pide el usuario dueño de B por id con include: User no es modelo de empresa, RLS lo oculta.
      const user = await asOrg(a.session, () =>
        t.db.tenant((tx) =>
          tx.user.findUnique({ where: { id: b.session.user.id }, include: { memberships: true } }),
        ),
      );
      expect(user).toBeNull();
    });
  });

  describe('through the API', () => {
    it('/me always answers with the caller org', async () => {
      const me = (await (await a.client.get('/v1/auth/me')).json()) as SessionResponse;
      expect(me.organization.id).toBe(a.session.organization.id);
    });

    it('A cannot create invitations in B (anti-BOLA on :orgId)', async () => {
      const res = await a.client.post(`/v1/orgs/${b.session.organization.id}/invitations`, {
        email: uniqueEmail('intruder'),
        role: 'OWNER',
      });
      expect(res.status).toBe(403);
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const { rowCount } = await pg.query(
          'SELECT 1 FROM "Invitation" WHERE "organizationId" = $1',
          [b.session.organization.id],
        );
        expect(rowCount).toBe(1);
      });
    });

    it('a token minted for A cannot be replayed against B', async () => {
      // Mismo JWT de A, ruta de B: el guard compara con la empresa firmada en el token.
      const replay = new HttpClient(t.baseUrl);
      const access = a.client.cookies.get(AUTH_COOKIES.access);
      if (access) replay.cookies.set(AUTH_COOKIES.access, access);
      const res = await replay.post(`/v1/orgs/${b.session.organization.id}/invitations`, {
        email: uniqueEmail(),
        role: 'RECRUITER',
      });
      expect(res.status).toBe(403);
    });

    it('a removed member loses access immediately, even with a valid JWT', async () => {
      const c = await registerOrg(t.baseUrl, 'Org C');
      await withPg(TEST_DB.migrationUrl, (pg) =>
        pg.query('DELETE FROM "Membership" WHERE "userId" = $1', [c.session.user.id]),
      );
      expect((await c.client.get('/v1/auth/me')).status).toBe(401);
    });
  });
});
