import {
  notificationListSchema,
  type NotificationList,
  type SessionResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notify } from './notify.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  uniqueEmail,
  type TestApp,
} from '../test/test-app.js';

type Account = { client: HttpClient; session: SessionResponse };

describe('notifications (e2e)', () => {
  let t: TestApp;
  let owner: Account;
  let recruiter: HttpClient;
  let recruiterId: string;
  let other: Account;
  let orgId: string;
  let otherOrgId: string;
  const ENTITY = '00000000-0000-4000-8000-0000000000aa';

  const list = async (client: HttpClient, org: string, qs = ''): Promise<NotificationList> => {
    const res = await client.get(`/v1/orgs/${org}/notifications${qs}`);
    expect(res.status).toBe(200);
    return notificationListSchema.parse(await res.json());
  };

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Notif Org');
    other = await registerOrg(t.baseUrl, 'Other Org');
    orgId = owner.session.organization.id;
    otherOrgId = other.session.organization.id;

    const invite = await owner.client.post(`/v1/orgs/${orgId}/invitations`, {
      email: uniqueEmail('rita'),
      role: 'RECRUITER',
    });
    const { devOnlyToken } = (await invite.json()) as { devOnlyToken: string };
    recruiter = new HttpClient(t.baseUrl);
    const accepted = await recruiter.post('/v1/invitations/accept', {
      token: devOnlyToken,
      name: 'Rita',
      password: STRONG_PASSWORD,
    });
    recruiterId = ((await accepted.json()) as SessionResponse).user.id;
  });

  afterAll(async () => {
    await t.close();
  });

  const emit = (actorId: string | null = null, count = 1) =>
    t.db.asOrg(orgId, async (tx) => {
      for (let i = 0; i < count; i += 1) {
        await notify(tx, {
          organizationId: orgId,
          actorId,
          type: 'REPORT_READY',
          entityType: 'INTERVIEW',
          entityId: ENTITY,
          params: { candidateName: `Ada ${String(i)}`, jobTitle: 'Backend' },
        });
      }
    });

  it('emits one row per member and skips the actor', async () => {
    await emit(owner.session.user.id);
    const mine = await list(owner.client, orgId);
    const theirs = await list(recruiter, orgId);
    expect(mine.items).toHaveLength(0);
    expect(theirs.items).toHaveLength(1);
    expect(theirs.items[0]).toMatchObject({
      type: 'REPORT_READY',
      entityType: 'INTERVIEW',
      entityId: ENTITY,
      readAt: null,
      params: { candidateName: 'Ada 0', jobTitle: 'Backend' },
    });
    expect(theirs.unreadCount).toBe(1);
    expect(recruiterId).toBeTruthy();
  });

  it('never leaks notifications to another org or another user (anti-BOLA)', async () => {
    await emit();
    // La otra empresa no tiene nada propio.
    expect((await list(other.client, otherOrgId)).items).toHaveLength(0);
    // Pedir la lista de una empresa ajena la rechaza el guard.
    const foreign = await other.client.get(`/v1/orgs/${orgId}/notifications`);
    expect([403, 404]).toContain(foreign.status);
    // Marcar como leída una notificación de otro usuario: 404, y no cambia nada.
    const ownerFirst = (await list(owner.client, orgId)).items[0];
    if (!ownerFirst) throw new Error('owner has no notification');
    const stolen = await recruiter.post(`/v1/orgs/${orgId}/notifications/${ownerFirst.id}/read`);
    expect(stolen.status).toBe(404);
    const crossOrg = await other.client.post(
      `/v1/orgs/${otherOrgId}/notifications/${ownerFirst.id}/read`,
    );
    expect(crossOrg.status).toBe(404);
    expect((await list(owner.client, orgId)).items[0]?.readAt).toBeNull();
  });

  it('marks one as read and then all as read, updating unreadCount', async () => {
    const before = await list(recruiter, orgId);
    expect(before.unreadCount).toBeGreaterThanOrEqual(2);
    const first = before.items[0];
    if (!first) throw new Error('no notification');
    const one = await recruiter.post(`/v1/orgs/${orgId}/notifications/${first.id}/read`);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { unreadCount: number }).unreadCount).toBe(
      before.unreadCount - 1,
    );
    const all = await recruiter.post(`/v1/orgs/${orgId}/notifications/read-all`);
    expect(all.status).toBe(200);
    const after = await list(recruiter, orgId);
    expect(after.unreadCount).toBe(0);
    expect(after.items.every((n) => n.readAt !== null)).toBe(true);
    // El dueño conserva las suyas sin leer: read-all solo toca las propias.
    expect((await list(owner.client, orgId)).unreadCount).toBeGreaterThan(0);
  });

  it('paginates by cursor without repeating items and rejects bad queries', async () => {
    await emit(null, 5);
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const qs: string = `?limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const page: NotificationList = await list(owner.client, orgId, qs);
      expect(page.items.length).toBeLessThanOrEqual(2);
      for (const item of page.items) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 20);
    expect(seen.size).toBeGreaterThanOrEqual(6);
    expect((await owner.client.get(`/v1/orgs/${orgId}/notifications?cursor=nope`)).status).toBe(
      400,
    );
    expect((await owner.client.get(`/v1/orgs/${orgId}/notifications?userId=x`)).status).toBe(400);
    expect(
      (await owner.client.post(`/v1/orgs/${orgId}/notifications/not-a-uuid/read`)).status,
    ).toBe(400);
  });

  it('requires authentication', async () => {
    const res = await new HttpClient(t.baseUrl).get(`/v1/orgs/${orgId}/notifications`);
    expect(res.status).toBe(401);
  });

  it('a failing emission never breaks the surrounding transaction', async () => {
    const result = await t.db.asOrg(orgId, async (tx) => {
      // entityId con tipo inválido hace fallar el insert: el SAVEPOINT lo deshace.
      await notify(tx, {
        organizationId: orgId,
        type: 'REPORT_READY',
        entityType: 'INTERVIEW',
        entityId: 'not-a-uuid',
      });
      return tx.membership.count();
    });
    expect(result).toBeGreaterThanOrEqual(2);
  });
});
