import {
  platformAuditListSchema,
  platformOrgActivityListSchema,
  platformOrgDetailSchema,
  platformOrgListSchema,
  platformOverviewSchema,
  type SessionResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createCandidate,
  createInterview,
  createJob,
  tokenFromLink,
} from '../test/hiring-fixtures.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { DEMO_JOB_DRAFT } from '../demo/demo-ai.js';
import { setPlatformAdmin } from './admin-grant.cli.js';

const REASON = 'Abuse report #42: automated signups';

interface Org {
  client: HttpClient;
  session: SessionResponse;
  email: string;
}

async function errorOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

describe('platform admin panel (F8)', () => {
  let t: TestApp;
  let admin: Org;
  let owner: Org;
  let orgId: string;
  let candidateName: string;
  let candidateEmail: string;
  let magicLink: string | undefined;

  beforeAll(async () => {
    t = await createTestApp({ env: { PLATFORM_DATABASE_URL: TEST_DB.platformUrl } });
    admin = await registerOrg(t.baseUrl, 'Platform HQ');
    expect(await setPlatformAdmin(TEST_DB.migrationUrl, admin.email, true)).toBe('updated');
    expect(await setPlatformAdmin(TEST_DB.migrationUrl, admin.email, true)).toBe('unchanged');
    owner = await registerOrg(t.baseUrl, 'Target Co');
    orgId = owner.session.organization.id;
    candidateName = `Lucía Privada ${String(Date.now())}`;
    candidateEmail = `private-${String(Date.now())}@example.test`;
    const job = await createJob(owner.client, orgId, { title: 'Secret Role' });
    const candidate = await createCandidate(owner.client, orgId, {
      name: candidateName,
      email: candidateEmail,
    });
    await t.queue.drain();
    magicLink = (await createInterview(owner.client, orgId, job.id, candidate.id)).devOnlyMagicLink;
  });

  afterAll(async () => {
    await t.close();
  });

  it('exposes isPlatformAdmin only to admins in the session', async () => {
    const me = (await (await admin.client.get('/v1/auth/me')).json()) as SessionResponse;
    expect(me.user.isPlatformAdmin).toBe(true);
    const other = (await (await owner.client.get('/v1/auth/me')).json()) as SessionResponse;
    expect(other.user.isPlatformAdmin).toBeUndefined();
  });

  it('answers 404 to an OWNER (and 401 without a session) on every admin route', async () => {
    const routes: [string, string, unknown?][] = [
      ['GET', '/v1/admin/overview'],
      ['GET', '/v1/admin/orgs'],
      ['GET', `/v1/admin/orgs/${orgId}`],
      ['GET', '/v1/admin/audit'],
      ['PATCH', `/v1/admin/orgs/${orgId}/quotas`, { interviewsPerDay: 1, reason: REASON }],
      ['POST', `/v1/admin/orgs/${admin.session.organization.id}/suspend`, { reason: REASON }],
      ['POST', `/v1/admin/orgs/${orgId}/unsuspend`, { reason: REASON }],
    ];
    const anonymous = new HttpClient(t.baseUrl);
    for (const [method, path, body] of routes) {
      const res = await owner.client.request(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(await errorOf(res)).toBe('not_found');
      expect((await anonymous.request(method, path, body)).status).toBe(401);
    }
    // El OWNER no pudo cambiar nada.
    const detail = await admin.client.get(`/v1/admin/orgs/${admin.session.organization.id}`);
    expect(platformOrgDetailSchema.parse(await detail.json()).organization.status).toBe('ACTIVE');
  });

  it('a revoked admin loses access on the next request (flag re-read from the DB)', async () => {
    const other = await registerOrg(t.baseUrl, 'Temp Admin Co');
    await setPlatformAdmin(TEST_DB.migrationUrl, other.email, true);
    expect((await other.client.get('/v1/admin/overview')).status).toBe(200);
    expect(await setPlatformAdmin(TEST_DB.migrationUrl, other.email, false)).toBe('updated');
    expect((await other.client.get('/v1/admin/overview')).status).toBe(404);
  });

  it('lists aggregates only: no candidate names, emails or member identities', async () => {
    const overview = await admin.client.get('/v1/admin/overview');
    expect(overview.status).toBe(200);
    const overviewText = await overview.text();
    platformOverviewSchema.parse(JSON.parse(overviewText));

    const list = await admin.client.get(`/v1/admin/orgs?q=${encodeURIComponent('Target Co')}`);
    expect(list.status).toBe(200);
    const listText = await list.text();
    const parsed = platformOrgListSchema.parse(JSON.parse(listText));
    expect(parsed.items.some((o) => o.id === orgId)).toBe(true);

    const detail = await admin.client.get(`/v1/admin/orgs/${orgId}`);
    expect(detail.status).toBe(200);
    const detailText = await detail.text();
    const body = platformOrgDetailSchema.parse(JSON.parse(detailText));
    expect(body.organization.interviews).toBe(1);
    expect(body.organization.jobs).toBe(1);

    for (const text of [overviewText, listText, detailText]) {
      expect(text).not.toContain(candidateName);
      expect(text).not.toContain(candidateEmail);
      expect(text).not.toContain(owner.email);
      expect(text).not.toContain('Secret Role');
    }
    expect((await admin.client.get('/v1/admin/orgs?pageSize=500')).status).toBe(400);
    expect((await admin.client.get('/v1/admin/orgs/not-a-uuid')).status).toBe(404);
  });

  it('pages the org activity by cursor without leaking other orgs or identities', async () => {
    // Actividad conocida: 3 filas extra de esta empresa con la MISMA fecha (desempate por id).
    const at = '2026-06-01T12:00:00.000Z';
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      for (let i = 0; i < 3; i++) {
        await pg.query(
          `INSERT INTO "AuditLog" (id, "organizationId", action, "targetType", "createdAt", "after")
           VALUES (gen_random_uuid(), $1, 'interview.link_resent', 'Interview', $2, $3)`,
          [orgId, at, JSON.stringify({ email: candidateEmail })],
        );
      }
    });
    const path = `/v1/admin/orgs/${orgId}/activity`;
    const ids: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Response = await admin.client.get(
        `${path}?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(candidateEmail);
      expect(text).not.toContain(owner.email);
      const page = platformOrgActivityListSchema.parse(JSON.parse(text));
      expect(page.items.length).toBeLessThanOrEqual(2);
      ids.push(...page.items.map((a) => a.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 50);
    expect(new Set(ids).size).toBe(ids.length);
    const total = await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM "AuditLog" WHERE "organizationId" = $1',
        [orgId],
      );
      return rows[0]?.n ?? 0;
    });
    expect(ids).toHaveLength(total);

    // El primer lote coincide con el resumen del detalle (las 20 más nuevas).
    const detail = platformOrgDetailSchema.parse(
      await (await admin.client.get(`/v1/admin/orgs/${orgId}`)).json(),
    );
    expect(ids.slice(0, detail.recentActivity.length)).toEqual(
      detail.recentActivity.map((a) => a.id),
    );

    // Un cursor de esta empresa usado en otra solo recorre la otra.
    const first = platformOrgActivityListSchema.parse(
      await (await admin.client.get(`${path}?limit=1`)).json(),
    );
    const otherOrg = admin.session.organization.id;
    const foreign = platformOrgActivityListSchema.parse(
      await (
        await admin.client.get(
          `/v1/admin/orgs/${otherOrg}/activity?limit=100&cursor=${first.nextCursor ?? ''}`,
        )
      ).json(),
    );
    expect(foreign.items.filter((a) => ids.includes(a.id))).toEqual([]);

    // Entradas inválidas: 400; empresa inexistente: 404; quien no es admin: 404; sin sesión: 401.
    for (const bad of ['limit=0', 'limit=101', 'cursor=x', 'page=2', 'limit=1&limit=2']) {
      expect((await admin.client.get(`${path}?${bad}`)).status, bad).toBe(400);
    }
    expect(
      (await admin.client.get('/v1/admin/orgs/00000000-0000-4000-8000-000000000000/activity'))
        .status,
    ).toBe(404);
    expect((await owner.client.get(path)).status).toBe(404);
    expect((await new HttpClient(t.baseUrl).get(path)).status).toBe(401);
  });

  it('suspends an org with a reason: members get 403, candidates a neutral state, all audited', async () => {
    const noReason = await admin.client.post(`/v1/admin/orgs/${orgId}/suspend`, {});
    expect(noReason.status).toBe(400);
    const own = await admin.client.post(`/v1/admin/orgs/${admin.session.organization.id}/suspend`, {
      reason: REASON,
    });
    expect(own.status).toBe(409);

    const suspended = await admin.client.post(`/v1/admin/orgs/${orgId}/suspend`, {
      reason: REASON,
    });
    expect(suspended.status).toBe(200);
    expect(platformOrgDetailSchema.parse(await suspended.json()).organization.status).toBe(
      'SUSPENDED',
    );
    expect(
      (await admin.client.post(`/v1/admin/orgs/${orgId}/suspend`, { reason: REASON })).status,
    ).toBe(409);

    const blocked = await owner.client.get(`/v1/orgs/${orgId}/candidates`);
    expect(blocked.status).toBe(403);
    expect(await errorOf(blocked)).toBe('org_suspended');
    const me = (await (await owner.client.get('/v1/auth/me')).json()) as SessionResponse;
    expect(me.organization.status).toBe('SUSPENDED');

    const candidate = new HttpClient(t.baseUrl);
    const entered = await candidate.post('/v1/candidate/sessions', {
      token: tokenFromLink(magicLink),
    });
    expect(entered.status).not.toBe(200);
    expect(await errorOf(entered)).not.toBe('org_suspended');

    const audit = await admin.client.get(
      `/v1/admin/audit?orgId=${orgId}&action=platform.org.suspended`,
    );
    const entries = platformAuditListSchema.parse(await audit.json()).items;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.reason).toBe(REASON);
    expect(entries[0]?.actor?.id).toBe(admin.session.user.id);
    const orgAudit = await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(
        `SELECT "actorId"::text AS "actorId" FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'platform.org.suspended'`,
        [orgId],
      ),
    );
    expect(orgAudit.rows).toEqual([{ actorId: admin.session.user.id }]);

    const back = await admin.client.post(`/v1/admin/orgs/${orgId}/unsuspend`, { reason: REASON });
    expect(back.status).toBe(200);
    expect((await owner.client.get(`/v1/orgs/${orgId}/candidates`)).status).toBe(200);
    expect(
      (await admin.client.post(`/v1/admin/orgs/${orgId}/unsuspend`, { reason: REASON })).status,
    ).toBe(409);
  });

  it('enforces the per-org interviews-per-day quota set from the panel', async () => {
    const org = await registerOrg(t.baseUrl, 'Quota Co');
    const id = org.session.organization.id;
    const set = await admin.client.patch(`/v1/admin/orgs/${id}/quotas`, {
      interviewsPerDay: 1,
      reason: REASON,
    });
    expect(set.status).toBe(200);
    expect(platformOrgDetailSchema.parse(await set.json()).organization.quotas.effective).toEqual(
      expect.objectContaining({ interviewsPerDay: 1 }),
    );
    const job = await createJob(org.client, id);
    const a = await createCandidate(org.client, id);
    const b = await createCandidate(org.client, id);
    await createInterview(org.client, id, job.id, a.id);
    const second = await org.client.post(`/v1/orgs/${id}/interviews`, {
      jobId: job.id,
      candidateId: b.id,
    });
    expect(second.status).toBe(429);
    expect(await errorOf(second)).toBe('interview_quota_exceeded');
    const audit = platformAuditListSchema.parse(
      await (await admin.client.get(`/v1/admin/audit?orgId=${id}`)).json(),
    );
    expect(audit.items.map((e) => e.action)).toEqual(
      expect.arrayContaining(['platform.org.quotas_updated', 'org.interview_quota.exceeded']),
    );
  });

  it('warns owners at 80% of the monthly AI budget and cuts AI at 100% (once per month)', async () => {
    const org = await registerOrg(t.baseUrl, 'Budget Co');
    const id = org.session.organization.id;
    await admin.client.patch(`/v1/admin/orgs/${id}/quotas`, {
      monthlyAiBudgetUsd: 1,
      reason: REASON,
    });
    const spend = (usd: number) =>
      withPg(TEST_DB.migrationUrl, (pg) =>
        pg.query(
          `INSERT INTO "AiCall" (id, "organizationId", task, provider, model, "promptRef", "inputTokens", "outputTokens", "costUsd", "latencyMs", success)
           VALUES (gen_random_uuid(), $1, 'job_draft', 'anthropic', 'test', 'test@1', 1, 1, $2, 10, true)`,
          [id, usd],
        ),
      );
    const draft = () =>
      org.client.post(`/v1/orgs/${id}/jobs/draft`, {
        brief: 'Backend engineer for payments',
        language: 'en',
      });
    const budgetMails = () => t.email.sent.filter((m) => m.to === org.email);

    t.ai.respond('job_draft', () => DEMO_JOB_DRAFT);
    await spend(0.85);
    expect((await draft()).status).toBe(200);
    expect(budgetMails()).toHaveLength(1);
    await spend(0.3);
    const cut = await draft();
    expect(cut.status).toBe(429);
    expect(await errorOf(cut)).toBe('ai_budget_exceeded');
    expect((await draft()).status).toBe(429);
    expect(budgetMails()).toHaveLength(2);
    const audit = platformAuditListSchema.parse(
      await (await admin.client.get(`/v1/admin/audit?orgId=${id}`)).json(),
    );
    expect(
      audit.items.filter((e) => e.action.startsWith('org.ai_budget')).map((e) => e.action),
    ).toEqual(expect.arrayContaining(['org.ai_budget.warning', 'org.ai_budget.exceeded']));
    // El gasto simulado no debe contar para el tope global de otros tests de la misma base.
    await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`DELETE FROM "AiCall" WHERE "organizationId" = $1 AND provider = 'anthropic'`, [id]),
    );
  });
});

describe('platform role (direct SQL): nothing outside its explicit policies', () => {
  const denied = (sql: string, params: unknown[] = []) =>
    withPg(TEST_DB.platformUrl, async (pg) => {
      await expect(pg.query(sql, params)).rejects.toThrow(/permission denied|row-level security/);
    });

  it('cannot read candidate PII, transcripts, recordings, reports or audit details', async () => {
    await denied(`SELECT "email" FROM "Candidate" LIMIT 1`);
    await denied(`SELECT "name" FROM "Candidate" LIMIT 1`);
    await denied(`SELECT "text" FROM "TranscriptSegment" LIMIT 1`);
    await denied(`SELECT "key" FROM "Recording" LIMIT 1`);
    await denied(`SELECT "narrative" FROM "Report" LIMIT 1`);
    await denied(`SELECT "result" FROM "Evaluation" LIMIT 1`);
    await denied(`SELECT "before" FROM "AuditLog" LIMIT 1`);
    await denied(`SELECT "promptRef" FROM "AiCall" LIMIT 1`);
    await denied(`SELECT "magicLinkHash" FROM "Interview" LIMIT 1`);
    await denied(`SELECT "tokenHash" FROM "RefreshToken" LIMIT 1`);
    await denied(`SELECT "passwordHash" FROM "User" LIMIT 1`);
  });

  it('cannot write outside suspension and quotas (people policies: platform-users.e2e.test.ts)', async () => {
    await denied(`UPDATE "Organization" SET "name" = 'pwned'`);
    await denied(`UPDATE "Organization" SET "isDemo" = true`);
    await denied(`UPDATE "User" SET "isPlatformAdmin" = true`);
    await denied(`DELETE FROM "Organization"`);
    await denied(`DELETE FROM "PlatformAuditLog"`);
    await denied(
      `INSERT INTO "AuditLog" (id, "organizationId", action) SELECT gen_random_uuid(), id, 'interview.created' FROM "Organization" LIMIT 1`,
    );
  });
});
