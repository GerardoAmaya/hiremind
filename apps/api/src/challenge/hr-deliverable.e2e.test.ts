import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  candidateDeliverableSchema,
  challengeDetailWithRolesSchema,
  hrDeliverableSchema,
  type CandidateDeliverable,
  type HrDeliverable,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadSampleHrCase } from './challenge-samples.js';
import { getRoleChallenge, setupRoleCandidate } from '../test/roles-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T = unknown>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body as T;
}

/** La entrega de ejemplo de demo-solutions/ (válida contra el contrato). */
async function hrDeliverable(): Promise<HrDeliverable> {
  const path = resolve(
    import.meta.dirname,
    '../../../../demo-solutions/hr-telecable/deliverable.json',
  );
  return hrDeliverableSchema.parse(JSON.parse(await readFile(path, 'utf8')));
}

const put = (client: HttpClient, body: unknown) =>
  client.request('PUT', '/v1/candidate/deliverable/draft', body);

describe('HR deliverable (e2e)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;
  let orgCount = 0;

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(async () => {
    orgCount += 1;
    const registered = await registerOrg(t.baseUrl, `HR Org ${String(orgCount)}`);
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('generates and publishes an HR case; the recruiter sees the traps', async () => {
    const { jobId } = await setupRoleCandidate(t, owner, orgId, 'HR');
    const detail = challengeDetailWithRolesSchema.parse(
      await getRoleChallenge(owner, orgId, jobId),
    );
    expect(detail).toMatchObject({ type: 'DELIVERABLE', template: 'HR', status: 'PUBLISHED' });
    expect(detail.product).toBeNull();
    expect(detail.accounting).toBeNull();
    const sample = await loadSampleHrCase();
    expect(detail.hr?.traps).toEqual(sample.traps);
  });

  it('a broken HR case fails generation in a controlled way', async () => {
    const sample = await loadSampleHrCase();
    const broken = { ...sample, traps: sample.traps.map((x) => ({ ...x, kind: 'BIAS' as const })) };
    const { jobId } = await setupRoleCandidate(t, owner, orgId, 'HR', { publish: false });
    t.ai.respond('challenge_gen_hr', () => broken);
    expect((await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`)).status).toBe(
      202,
    );
    await t.queue.drain();
    expect((await getRoleChallenge(owner, orgId, jobId)).status).toBe('FAILED');
  });

  it('candidate flow: HR view without traps, HR drafts, PRODUCT body rejected, submit', async () => {
    const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, 'HR');
    const ready = candidateDeliverableSchema.parse(
      await json(await candidate.get('/v1/candidate/deliverable')),
    );
    expect(ready).toMatchObject({ status: 'READY', template: 'HR', hrCase: null, case: null });
    const started = candidateDeliverableSchema.parse(
      await json(await candidate.post('/v1/candidate/deliverable/start')),
    );
    expect(started.hrCase?.candidateProfiles).toHaveLength(3);
    expect(started.case).toBeNull();
    const text = JSON.stringify(started);
    for (const hidden of ['traps', 'expectedInsights', 'descriptors'])
      expect(text).not.toContain(hidden);
    // El caso de RRHH no expone la pista de la trampa.
    expect(text).not.toContain('whereInCase');

    await json(await put(candidate, { jobProfile: { mission: 'Liderar el turno vespertino' } }));
    // Un borrador de producto no vale en un caso de RRHH.
    expect((await put(candidate, { mvp: 'Solo pre-pedidos' })).status).toBe(400);
    const view = await json<CandidateDeliverable>(await candidate.get('/v1/candidate/deliverable'));
    expect(view.hrDraft).toEqual({ jobProfile: { mission: 'Liderar el turno vespertino' } });
    expect(view.draft).toBeNull();

    const deliverable = await hrDeliverable();
    // Pesos que no suman 100: 400.
    const badWeights = {
      ...deliverable,
      scorecard: deliverable.scorecard.map((s, i) =>
        i === 0 ? { ...s, weight: s.weight + 1 } : s,
      ),
    };
    expect((await candidate.post('/v1/candidate/deliverable/submit', badWeights)).status).toBe(400);
    const submitted = candidateDeliverableSchema.parse(
      await json(await candidate.post('/v1/candidate/deliverable/submit', deliverable)),
    );
    expect(submitted.status).toBe('SUBMITTED');
    expect(submitted.hrDraft?.candidateAssessment).toHaveLength(3);
    const [state] = await sql<{ status: string }>(`SELECT status FROM "Interview" WHERE id = $1`, [
      interviewId,
    ]);
    // La calificación corre en segundo plano y puede terminar antes de esta lectura.
    expect(state?.status).toMatch(/^(GRADING|DEFENSE)$/);
  });

  it('the scheduled close auto-submits the HR draft', async () => {
    const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, 'HR');
    await json(await candidate.post('/v1/candidate/deliverable/start'));
    await json(await put(candidate, { actionPlan: [] }));
    await sql(
      `UPDATE "Deliverable" SET "startedAt" = now() - interval '2 hours',
         "deadlineAt" = now() - interval '1 second' WHERE "interviewId" = $1`,
      [interviewId],
    );
    await t.queue.fireScheduled('close_challenge');
    const [row] = await sql<{ autoSubmitted: boolean; content: unknown }>(
      `SELECT "autoSubmitted", content FROM "Deliverable" WHERE "interviewId" = $1`,
      [interviewId],
    );
    expect(row).toEqual({ autoSubmitted: true, content: { actionPlan: [] } });
  });

  it('anti-BOLA: an HR candidate has no case, other orgs see nothing', async () => {
    const a = await setupRoleCandidate(t, owner, orgId, 'HR');
    expect((await a.candidate.get('/v1/candidate/case')).status).toBe(404);
    const other = await registerOrg(t.baseUrl, 'Other HR Org');
    expect(
      (
        await other.client.get(
          `/v1/orgs/${other.session.organization.id}/jobs/${a.jobId}/challenge`,
        )
      ).status,
    ).toBe(404);
  });
});
