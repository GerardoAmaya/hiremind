import { AiError } from '@hiremind/ai';
import type {
  HiringErrorResponse as ErrorResponse,
  Job,
  JobDraft,
  Persona,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { SAMPLE_DRAFT } from '../test/fake-ai.js';
import { createJob, GLOBAL_PERSONAS, jobInput } from '../test/hiring-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

describe('jobs and personas (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp({ env: { AI_DAILY_CALLS_PER_ORG: 3 } });
    owner = await registerOrg(t.baseUrl, 'Jobs Org');
    orgId = owner.session.organization.id;
  });

  beforeEach(() => {
    t.ai.reset();
  });

  afterAll(async () => {
    await t.close();
  });

  it('lists the seeded global personas (Lucía and Diego, es and en)', async () => {
    const res = await owner.client.get(`/v1/orgs/${orgId}/personas`);
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as { items: Persona[] };
    const globals = items.filter((p) => p.global);
    expect(globals).toHaveLength(4);
    expect(globals.map((p) => `${p.name}:${p.role}:${p.language}`).sort()).toEqual([
      'Diego:DEFENSE:en',
      'Diego:DEFENSE:es',
      'Lucía:BEHAVIORAL:en',
      'Lucía:BEHAVIORAL:es',
    ]);
    expect(globals.every((p) => p.avatarUrl === null)).toBe(true);
  });

  it('creates a job with defaults and reads it back', async () => {
    const job = await createJob(owner.client, orgId, { status: 'DRAFT' });
    expect(job).toMatchObject({
      title: 'Backend Engineer',
      challengeMinutes: 60,
      aiAllowed: false,
      weights: { behavioral: 20, tests: 30, review: 25, defense: 25 },
      status: 'DRAFT',
      technicalQuestions: 2,
    });
    const res = await owner.client.get(`/v1/orgs/${orgId}/jobs/${job.id}`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Job).id).toBe(job.id);

    const list = (await (await owner.client.get(`/v1/orgs/${orgId}/jobs`)).json()) as {
      items: Job[];
    };
    expect(list.items.some((j) => j.id === job.id)).toBe(true);
  });

  it('filters the list by title (case-insensitive, literal) and by status', async () => {
    const marker = `Zeta${String(Date.now())}`;
    const open = await createJob(owner.client, orgId, {
      title: `${marker} Platform`,
      status: 'OPEN',
    });
    const draft = await createJob(owner.client, orgId, {
      title: `${marker} Data`,
      status: 'DRAFT',
    });
    const ids = async (qs: string) =>
      (
        (await (await owner.client.get(`/v1/orgs/${orgId}/jobs?${qs}`)).json()) as { items: Job[] }
      ).items.map((j) => j.id);
    expect((await ids(`q=${marker.toLowerCase()}`)).sort()).toEqual([open.id, draft.id].sort());
    expect(await ids(`q=${marker}&status=DRAFT`)).toEqual([draft.id]);
    expect(await ids(`q=${marker}%20plat`)).toEqual([open.id]);
    // Los comodines de LIKE son texto literal, no patrones.
    expect(await ids(`q=${marker}%25`)).toEqual([]);
    expect((await owner.client.get(`/v1/orgs/${orgId}/jobs?q=${'x'.repeat(101)}`)).status).toBe(
      400,
    );
    expect((await owner.client.get(`/v1/orgs/${orgId}/jobs?sort=title`)).status).toBe(400);
  });

  it('rejects personas with the wrong role or that do not exist', async () => {
    const swapped = await owner.client.post(
      `/v1/orgs/${orgId}/jobs`,
      jobInput({
        behavioralPersonaId: GLOBAL_PERSONAS.defenseEs,
        defensePersonaId: GLOBAL_PERSONAS.behavioralEs,
      }),
    );
    expect(swapped.status).toBe(400);
    const missing = await owner.client.post(
      `/v1/orgs/${orgId}/jobs`,
      jobInput({ defensePersonaId: '00000000-0000-7000-8000-0000000000ff' }),
    );
    expect(missing.status).toBe(400);
  });

  it('rejects invalid weights and unknown fields', async () => {
    const weights = await owner.client.post(
      `/v1/orgs/${orgId}/jobs`,
      jobInput({ weights: { behavioral: 50, tests: 50, review: 50, defense: 0 } }),
    );
    expect(weights.status).toBe(400);
    const extra = await owner.client.post(`/v1/orgs/${orgId}/jobs`, {
      ...jobInput(),
      organizationId: orgId,
    });
    expect(extra.status).toBe(400);
  });

  it('PATCH only touches the fields sent', async () => {
    const job = await createJob(owner.client, orgId, {
      challengeMinutes: 90,
      aiAllowed: true,
      weights: { behavioral: 10, tests: 40, review: 25, defense: 25 },
    });
    const res = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
      title: 'Senior Backend Engineer',
    });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Job;
    expect(updated).toMatchObject({
      title: 'Senior Backend Engineer',
      challengeMinutes: 90,
      aiAllowed: true,
      weights: { behavioral: 10, tests: 40, review: 25, defense: 25 },
      status: 'OPEN',
    });
    const wrongPersona = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
      defensePersonaId: GLOBAL_PERSONAS.behavioralEn,
    });
    expect(wrongPersona.status).toBe(400);
  });

  it('accepts technicalQuestions 0..3 on create and patch, and rejects out of range', async () => {
    const job = await createJob(owner.client, orgId, { technicalQuestions: 0 });
    expect(job.technicalQuestions).toBe(0);
    const three = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
      technicalQuestions: 3,
    });
    expect(three.status).toBe(200);
    expect(((await three.json()) as Job).technicalQuestions).toBe(3);
    // Un PATCH de otro campo no la reinicia al default.
    const title = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, { title: 'QA x' });
    expect(((await title.json()) as Job).technicalQuestions).toBe(3);

    for (const technicalQuestions of [4, -1, 1.5]) {
      const created = await owner.client.post(
        `/v1/orgs/${orgId}/jobs`,
        jobInput({ technicalQuestions }),
      );
      expect(created.status).toBe(400);
      const patched = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
        technicalQuestions,
      });
      expect(patched.status).toBe(400);
    }
  });

  it('the DB CHECK rejects technicalQuestions outside 0..3 even bypassing the API', async () => {
    const job = await createJob(owner.client, orgId);
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      await expect(
        pg.query('UPDATE "Job" SET "technicalQuestions" = 4 WHERE id = $1', [job.id]),
      ).rejects.toThrow(/Job_technicalQuestions_range/);
      await expect(
        pg.query('UPDATE "Job" SET "technicalQuestions" = -1 WHERE id = $1', [job.id]),
      ).rejects.toThrow(/Job_technicalQuestions_range/);
      const ok = await pg.query('UPDATE "Job" SET "technicalQuestions" = 0 WHERE id = $1', [
        job.id,
      ]);
      expect(ok.rowCount).toBe(1);
    });
  });

  it('returns 404 for unknown or malformed job ids', async () => {
    expect(
      (await owner.client.get(`/v1/orgs/${orgId}/jobs/00000000-0000-7000-8000-0000000000aa`))
        .status,
    ).toBe(404);
    expect((await owner.client.get(`/v1/orgs/${orgId}/jobs/not-a-uuid`)).status).toBe(404);
  });

  it('a RECRUITER can manage jobs too', async () => {
    const inv = await owner.client.post(`/v1/orgs/${orgId}/invitations`, {
      email: `recruiter-${String(Date.now())}@example.test`,
      role: 'RECRUITER',
    });
    const { devOnlyToken } = (await inv.json()) as { devOnlyToken: string };
    const recruiter = new HttpClient(t.baseUrl);
    const accepted = await recruiter.post('/v1/invitations/accept', {
      token: devOnlyToken,
      name: 'Recruiter',
      password: 'correct horse battery staple',
    });
    expect(accepted.status).toBe(200);
    await createJob(recruiter, orgId);
  });

  describe('job draft (AI)', () => {
    it('returns the validated draft and records the call in AiCall', async () => {
      t.ai.respond('job_draft', () => SAMPLE_DRAFT);
      const res = await owner.client.post(`/v1/orgs/${orgId}/jobs/draft`, {
        brief: 'Necesitamos alguien que haga APIs en NestJS',
        language: 'es',
      });
      expect(res.status).toBe(200);
      // El borrador de muestra no trae datos de publicación: salen vacíos, nunca inventados.
      expect((await res.json()) as JobDraft).toEqual({
        ...SAMPLE_DRAFT,
        responsibilities: [],
        requirements: [],
        benefits: [],
        workplaceType: null,
        employmentType: null,
      });
      expect(t.ai.calls).toEqual([{ task: 'job_draft', organizationId: orgId }]);
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const { rows } = await pg.query<{ promptRef: string; success: boolean }>(
          'SELECT "promptRef", success FROM "AiCall" WHERE "organizationId" = $1',
          [orgId],
        );
        expect(rows).toContainEqual({ promptRef: 'test-job-draft@1', success: true });
      });
    });

    it('maps provider failures to 503 and invalid output to 503 without details', async () => {
      t.ai.queue('job_draft', () => {
        throw new AiError('provider_unavailable', 'upstream said: secret internal detail');
      });
      const down = await owner.client.post(`/v1/orgs/${orgId}/jobs/draft`, {
        brief: 'Backend developer with Go',
        language: 'en',
      });
      expect(down.status).toBe(503);
      const body = (await down.json()) as ErrorResponse;
      expect(body.error).toBe('ai_unavailable');
      expect(JSON.stringify(body)).not.toContain('secret');

      t.ai.queue('job_draft', () => ({ title: 42 }));
      const invalid = await owner.client.post(`/v1/orgs/${orgId}/jobs/draft`, {
        brief: 'Backend developer with Go',
        language: 'en',
      });
      expect(invalid.status).toBe(503);
    });

    it('enforces the per-org daily AI quota with 429 quota_exceeded', async () => {
      // AI_DAILY_CALLS_PER_ORG = 3 y ya van 3 llamadas registradas hoy.
      t.ai.respond('job_draft', () => SAMPLE_DRAFT);
      const res = await owner.client.post(`/v1/orgs/${orgId}/jobs/draft`, {
        brief: 'Frontend developer with React',
        language: 'en',
      });
      expect(res.status).toBe(429);
      expect(((await res.json()) as ErrorResponse).error).toBe('quota_exceeded');
      expect(t.ai.calls).toHaveLength(0);

      // Otra empresa tiene su propia cuota.
      const other = await registerOrg(t.baseUrl, 'Other quota org');
      const ok = await other.client.post(`/v1/orgs/${other.session.organization.id}/jobs/draft`, {
        brief: 'Frontend developer with React',
        language: 'en',
      });
      expect(ok.status).toBe(200);
    });

    it('validates the brief', async () => {
      const res = await owner.client.post(`/v1/orgs/${orgId}/jobs/draft`, {
        brief: 'short',
        language: 'es',
      });
      expect(res.status).toBe(400);
    });
  });
});

describe('job draft rate limit (per org)', () => {
  it('limits drafts per organization with 429', async () => {
    const t = await createTestApp({ rateLimiter: new InMemoryRateLimiter() });
    try {
      const { client, session } = await registerOrg(t.baseUrl, 'Rate org');
      t.ai.respond('job_draft', () => SAMPLE_DRAFT);
      const statuses: number[] = [];
      for (let i = 0; i < 22; i += 1) {
        const res = await client.post(`/v1/orgs/${session.organization.id}/jobs/draft`, {
          brief: 'Backend developer with Go',
          language: 'en',
        });
        statuses.push(res.status);
      }
      // 20 por hora por empresa; las 2 de más son 429 (cuota diaria por defecto: 50).
      expect(statuses.filter((s) => s === 200)).toHaveLength(20);
      expect(statuses.slice(-2)).toEqual([429, 429]);
    } finally {
      await t.close();
    }
  });
});
