import { randomUUID } from 'node:crypto';
import { platformAiSpendSchema, type PlatformAiSpend } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCandidate, createInterview, createJob } from '../test/hiring-fixtures.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { setPlatformAdmin } from './admin-grant.cli.js';

/** Gasto de IA por tarea, empresa, vacante y entrevista: datos sembrados y reglas de privacidad. */
describe('platform AI spend', () => {
  let t: TestApp;
  let admin: Awaited<ReturnType<typeof registerOrg>>;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let jobId: string;
  let interviewId: string;
  const deletedJobId = randomUUID();
  const candidateName = `Privado Gasto ${String(Date.now())}`;
  const candidateEmail = `gasto-${String(Date.now())}@example.test`;

  async function spend(query: string): Promise<{ status: number; body: PlatformAiSpend }> {
    const res = await admin.client.get(`/v1/admin/ai-spend?orgId=${orgId}&${query}`);
    const text = await res.text();
    expect(text).not.toContain(candidateName);
    expect(text).not.toContain(candidateEmail);
    expect(text).not.toContain(owner.email);
    return {
      status: res.status,
      body: res.status === 200 ? platformAiSpendSchema.parse(JSON.parse(text)) : ({} as never),
    };
  }

  beforeAll(async () => {
    t = await createTestApp({ env: { PLATFORM_DATABASE_URL: TEST_DB.platformUrl } });
    admin = await registerOrg(t.baseUrl, 'Spend HQ');
    await setPlatformAdmin(TEST_DB.migrationUrl, admin.email, true);
    owner = await registerOrg(t.baseUrl, 'Spend Co');
    orgId = owner.session.organization.id;
    const job = await createJob(owner.client, orgId, { title: 'Spend Role' });
    const candidate = await createCandidate(owner.client, orgId, {
      name: candidateName,
      email: candidateEmail,
    });
    await t.queue.drain();
    jobId = job.id;
    interviewId = (await createInterview(owner.client, orgId, job.id, candidate.id)).id;
    // Cuatro llamadas: por entrevista (sin jobId propio: sale de la entrevista), por vacante,
    // de una vacante ya borrada y sin atribuir (una fallida).
    const calls: [string, number, boolean, string | null, string | null][] = [
      ['code_review', 0.5, true, null, interviewId],
      ['report_verdict', 0.25, true, jobId, null],
      ['challenge_gen', 0.05, true, deletedJobId, null],
      ['job_draft', 0.2, false, null, null],
    ];
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      // Se parte de cero: crear la vacante y el candidato ya registró llamadas de IA falsas.
      await pg.query(`DELETE FROM "AiCall" WHERE "organizationId" = $1`, [orgId]);
      for (const [task, cost, ok, job_, iv] of calls) {
        await pg.query(
          `INSERT INTO "AiCall" (id, "organizationId", task, provider, model, "promptRef",
             "inputTokens", "outputTokens", "costUsd", "latencyMs", success, "jobId", "interviewId")
           VALUES (gen_random_uuid(), $1, $2, 'fake', 'fake-model', 'x@1', 100, 50, $3, 5, $4, $5, $6)`,
          [orgId, task, cost, ok, job_, iv],
        );
      }
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('answers 404 to a non-admin and 401 without a session, like the other platform routes', async () => {
    const res = await owner.client.get('/v1/admin/ai-spend');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe('not_found');
    expect((await new HttpClient(t.baseUrl).get('/v1/admin/ai-spend')).status).toBe(401);
  });

  it('an OWNER reads the spend of their own company only', async () => {
    const path = `/v1/orgs/${orgId}/ai-spend`;
    const res = await owner.client.get(`${path}?groupBy=task`);
    expect(res.status).toBe(200);
    const body = platformAiSpendSchema.parse(await res.json());
    expect(body.totals.calls).toBe(4);
    expect(body.totals.costUsd).toBeCloseTo(1, 6);
    // Sin la dimensión empresa: ni agrupar por ella ni pedir la de otra.
    expect((await owner.client.get(`${path}?groupBy=org`)).status).toBe(400);
    expect((await owner.client.get(`${path}?orgId=${admin.session.organization.id}`)).status).toBe(
      400,
    );
    // Anti-BOLA: el OWNER de otra empresa no entra a esta, y la suya no trae estas llamadas.
    expect([403, 404]).toContain((await admin.client.get(path)).status);
    const own = await admin.client.get(`/v1/orgs/${admin.session.organization.id}/ai-spend`);
    const ownBody = platformAiSpendSchema.parse(await own.json());
    expect(ownBody.items.some((i) => i.key === 'code_review')).toBe(false);
    expect((await new HttpClient(t.baseUrl).get(path)).status).toBe(401);
  });

  it('validates the query with a whitelist', async () => {
    for (const q of [
      'groupBy=candidate',
      'month=2026-13',
      'month=abc',
      'orgId=nope',
      'pageSize=500',
      'page=0',
      'extra=1',
      'month=1999-01',
      `month=${String(new Date().getUTCFullYear() + 1)}-01`,
    ]) {
      expect((await admin.client.get(`/v1/admin/ai-spend?${q}`)).status, q).toBe(400);
    }
  });

  it('groups by task', async () => {
    const { body } = await spend('groupBy=task');
    expect(body.totals.calls).toBe(4);
    expect(body.totals.failedCalls).toBe(1);
    expect(body.totals.costUsd).toBeCloseTo(1.0, 6);
    expect(body.totals.interviewsWithSpend).toBe(1);
    expect(body.totals.avgCostPerInterviewUsd).toBeCloseTo(0.5, 6);
    expect(body.items.map((i) => i.key)).toEqual([
      'code_review',
      'report_verdict',
      'job_draft',
      'challenge_gen',
    ]);
    expect(body.items[0]?.share).toBeCloseTo(0.5, 6);
    expect(body.total).toBe(4);
  });

  it('groups by company', async () => {
    const { body } = await spend('groupBy=org');
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ key: orgId, label: 'Spend Co', calls: 4 });
  });

  it('groups by job: COALESCE from the interview, deleted job, one unattributed row', async () => {
    const { body } = await spend('groupBy=job');
    const byKey = new Map(body.items.map((i) => [i.key, i]));
    // 0.5 (vía la entrevista) + 0.25 (jobId propio) = 0.75, con el título y la empresa.
    expect(byKey.get(jobId)).toMatchObject({
      label: 'Spend Role',
      secondaryLabel: 'Spend Co',
      deleted: false,
      calls: 2,
    });
    expect(byKey.get(jobId)?.costUsd).toBeCloseTo(0.75, 6);
    expect(byKey.get(deletedJobId)).toMatchObject({ deleted: true, label: null });
    const unattributed = body.items.filter((i) => i.unattributed);
    expect(unattributed).toHaveLength(1);
    expect(unattributed[0]).toMatchObject({ key: null, calls: 1 });
  });

  it('groups by interview: short id, job title, company and status; no candidate', async () => {
    const { body } = await spend('groupBy=interview');
    const row = body.items.find((i) => i.key === interviewId);
    expect(row).toMatchObject({
      label: interviewId.slice(0, 8),
      secondaryLabel: 'Spend Role',
      orgName: 'Spend Co',
      deleted: false,
    });
    expect(row?.status).not.toBeNull();
    expect(body.items.filter((i) => i.unattributed)).toHaveLength(1);
  });

  it('paginates by cost with a stable order', async () => {
    const first = (await spend('groupBy=task&pageSize=2&page=1')).body;
    const second = (await spend('groupBy=task&pageSize=2&page=2')).body;
    const third = (await spend('groupBy=task&pageSize=2&page=3')).body;
    expect(first.total).toBe(4);
    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(2);
    expect(third.items).toHaveLength(0);
    expect(new Set([...first.items, ...second.items].map((i) => i.key)).size).toBe(4);
  });

  it('filters by company and reports an empty period', async () => {
    const other = await registerOrg(t.baseUrl, 'Quiet Co');
    const quiet = await admin.client.get(
      `/v1/admin/ai-spend?groupBy=job&orgId=${other.session.organization.id}`,
    );
    const body = platformAiSpendSchema.parse(await quiet.json());
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totals.avgCostPerInterviewUsd).toBeNull();
  });

  it('the platform role reads only the three new columns and still no candidate data', async () => {
    await withPg(TEST_DB.platformUrl, async (pg) => {
      await pg.query(`SELECT "jobId", "interviewId" FROM "AiCall" LIMIT 1`);
      await pg.query(`SELECT "title" FROM "Job" LIMIT 1`);
      await pg.query(`SELECT "jobId" FROM "Interview" LIMIT 1`);
      for (const sql of [
        `SELECT "description" FROM "Job" LIMIT 1`,
        `SELECT "candidateId" FROM "Interview" LIMIT 1`,
        `SELECT "correlationId" FROM "AiCall" LIMIT 1`,
      ]) {
        await expect(pg.query(sql)).rejects.toThrow(/permission denied/);
      }
    });
  });
});
