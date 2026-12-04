import { randomUUID } from 'node:crypto';
import {
  challengeDetailWithRolesSchema,
  CHALLENGE_MAX_GENERATION_ATTEMPTS,
  jobSchema,
  type GeneratedQaChallenge,
} from '@hiremind/shared';
import { decodeBundle, decryptHiddenTests } from '@hiremind/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postRunnerResult } from '../test/challenge-fixtures.js';
import { SAMPLE_DRAFT } from '../test/fake-ai.js';
import { createJob, jobInput } from '../test/hiring-fixtures.js';
import {
  getRoleChallenge,
  lastQaRequest,
  PRODUCT_JOB,
  publishProductChallenge,
  QA_JOB,
  qaRunnerResult,
  sampleProduct,
  sampleQa,
  setupRoleCandidate,
} from '../test/roles-fixtures.js';
import { MemoryStorageService } from '../storage/storage.service.js';
import {
  createTestApp,
  registerOrg,
  TEST_HIDDEN_TESTS_KEY,
  type HttpClient,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { applyBugs } from './qa-challenge.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

describe('F4.5 job categories, QA and PRODUCT challenges (e2e)', () => {
  let t: TestApp;
  let storage: MemoryStorageService;
  let owner: HttpClient;
  let orgId: string;
  let qa: GeneratedQaChallenge;

  const base = (jobId: string) => `/v1/orgs/${orgId}/jobs/${jobId}/challenge`;

  beforeAll(async () => {
    storage = new MemoryStorageService();
    t = await createTestApp({ storage });
    const registered = await registerOrg(t.baseUrl, 'Roles Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
    qa = await sampleQa();
  });

  afterAll(async () => {
    await t.close();
  });

  describe('job category and template', () => {
    it('defaults to ENGINEERING and accepts the allowed combinations', async () => {
      const engineering = jobSchema.parse(await createJob(owner, orgId));
      expect(engineering).toMatchObject({ category: 'ENGINEERING', template: 'API' });
      for (const [category, template] of [
        ['ENGINEERING', 'FULLSTACK'],
        ['QA', 'QA'],
        ['PRODUCT', 'PRODUCT'],
        ['ACCOUNTING', 'ACCOUNTING'],
        ['AUDIT', 'AUDIT'],
        ['HR', 'HR'],
      ] as const) {
        const job = await createJob(owner, orgId, { category, template });
        expect(job).toMatchObject({ category, template });
      }
    });

    it('create: 422 for a mismatched template or a category that is not available yet', async () => {
      for (const [category, template] of [
        ['QA', 'API'],
        ['ENGINEERING', 'PRODUCT'],
        ['PRODUCT', 'QA'],
        ['AUDIT', 'API'],
        ['HR', 'PRODUCT'],
        ['ACCOUNTING', 'AUDIT'],
        ['PRODUCT', 'HR'],
      ] as const) {
        const res = await owner.post(`/v1/orgs/${orgId}/jobs`, jobInput({ category, template }));
        expect({ category, template, status: res.status }).toEqual({
          category,
          template,
          status: 422,
        });
        expect(await res.json()).toMatchObject({ error: 'validation_failed' });
      }
      // Una categoría inexistente sigue siendo un cuerpo mal formado (400).
      const unknown = await owner.post(`/v1/orgs/${orgId}/jobs`, {
        ...jobInput(),
        category: 'MARKETING',
      });
      expect(unknown.status).toBe(400);
    });

    it('patch: validates the merged job, both ways', async () => {
      const job = await createJob(owner, orgId);
      const path = `/v1/orgs/${orgId}/jobs/${job.id}`;
      // Solo la categoría (la plantilla guardada API no corresponde a QA).
      expect((await owner.patch(path, { category: 'QA' })).status).toBe(422);
      // Solo la plantilla (la categoría guardada ENGINEERING no admite PRODUCT).
      expect((await owner.patch(path, { template: 'PRODUCT' })).status).toBe(422);
      expect((await owner.patch(path, { category: 'ACCOUNTING' })).status).toBe(422);
      const moved = await owner.patch(path, { category: 'QA', template: 'QA' });
      expect(moved.status).toBe(200);
      expect(await moved.json()).toMatchObject({ category: 'QA', template: 'QA' });
      // Un PATCH de otro campo no revalida (ni rompe) la combinación guardada.
      expect((await owner.patch(path, { title: 'Senior QA Engineer' })).status).toBe(200);
      const [row] = await sql<{ category: string; template: string }>(
        `SELECT category, template FROM "Job" WHERE id = $1`,
        [job.id],
      );
      expect(row).toEqual({ category: 'QA', template: 'QA' });
    });

    it('patch: the template of a job with a published challenge cannot change (409)', async () => {
      const job = await createJob(owner, orgId, PRODUCT_JOB);
      await publishProductChallenge(t, owner, orgId, job.id);
      const res = await owner.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
        category: 'QA',
        template: 'QA',
      });
      expect(res.status).toBe(409);
    });

    it('job draft: keeps a coherent category suggestion and fixes or drops the rest', async () => {
      const draft = (body: object) => {
        t.ai.respond('job_draft', () => ({ ...SAMPLE_DRAFT, ...body }));
        return owner.post(`/v1/orgs/${orgId}/jobs/draft`, {
          brief: 'We need someone to own the product backlog of our mobile app.',
          language: 'en',
        });
      };
      expect(
        await (await draft({ category: 'PRODUCT', template: 'PRODUCT' })).json(),
      ).toMatchObject({ category: 'PRODUCT', template: 'PRODUCT' });
      expect(await (await draft({ category: 'QA', template: 'API' })).json()).toMatchObject({
        category: 'QA',
        template: 'QA',
      });
      // F4.5b: AUDIT ya se publica; la plantilla incoherente se corrige a la de la categoría.
      expect(await (await draft({ category: 'AUDIT', template: 'API' })).json()).toMatchObject({
        category: 'AUDIT',
        template: 'AUDIT',
      });
    });
  });

  describe('QA generation and validation', () => {
    async function generateQa(): Promise<{ jobId: string; challengeId: string }> {
      const job = await createJob(owner, orgId, QA_JOB);
      t.ai.respond('challenge_gen_qa', () => qa);
      const res = await owner.post(`${base(job.id)}/generate`);
      expect(res.status).toBe(202);
      const accepted = challengeDetailWithRolesSchema.parse(await res.json());
      expect(accepted).toMatchObject({ type: 'CODE', template: 'QA', qa: { bugs: [] } });
      await t.queue.drain();
      return { jobId: job.id, challengeId: accepted.id };
    }

    it('stores the encrypted tests and bugs, the reference and the all-bugs app; one VALIDATE_QA run', async () => {
      const { jobId, challengeId } = await generateQa();
      const detail = await getRoleChallenge(owner, orgId, jobId);
      expect(detail).toMatchObject({
        status: 'VALIDATING',
        template: 'QA',
        promptVersion: 'test-challenge-gen-qa@1',
        product: null,
      });
      expect(detail.qa?.bugs.map((b) => [b.key, b.detectedByReference])).toEqual(
        qa.bugs.map((b) => [b.key, null]),
      );
      // La vista del reclutador nunca trae los reemplazos (son la respuesta).
      const serialized = JSON.stringify(detail);
      for (const r of qa.bugs.flatMap((b) => b.replacements)) {
        expect(serialized).not.toContain(JSON.stringify(r.replace).slice(1, -1));
      }
      expect(detail.validation.map((v) => [v.purpose, v.outcome])).toEqual([
        ['VALIDATE_QA', 'pending'],
      ]);

      const [row] = await sql<{
        testsKey: string;
        referenceKey: string;
        templateKey: string;
        bugsKey: string;
      }>(
        `SELECT "testsKey", "referenceKey", "templateKey", "bugsKey" FROM "Challenge" WHERE id = $1`,
        [challengeId],
      );
      if (row === undefined) throw new Error('missing row');
      const object = (key: string) => Buffer.from(storage.objects.get(key)?.body ?? []);
      const tests = decryptHiddenTests(
        object(row.testsKey).toString('utf8'),
        TEST_HIDDEN_TESTS_KEY,
        challengeId,
      );
      expect(tests.map((f) => f.path)).toEqual(qa.referenceTests.map((f) => f.path));
      const bugsBlob = object(row.bugsKey).toString('utf8');
      expect(bugsBlob.startsWith('hm1.')).toBe(true);
      expect(bugsBlob).not.toContain('BUG-1');
      const bugs = decryptHiddenTests(bugsBlob, TEST_HIDDEN_TESTS_KEY, challengeId);
      expect(bugs.map((f) => JSON.parse(f.content) as unknown)).toEqual(qa.bugs);
      expect(decodeBundle(object(row.referenceKey))).toEqual(qa.referenceApp);
      expect(decodeBundle(object(row.templateKey))).toEqual(applyBugs(qa.referenceApp, qa.bugs));

      const requests = t.runner.requests.filter((r) => r.challengeId === challengeId);
      expect(requests).toHaveLength(1);
      const request = requests[0];
      expect(request).toMatchObject({ purpose: 'VALIDATE_QA', template: 'QA' });
      expect(request?.workspace).toMatchObject({ kind: 'bundle' });
      expect(request?.workspace.kind === 'bundle' && request.workspace.url).toContain(
        encodeURIComponent(row.referenceKey),
      );
      expect(request?.variants?.map((v) => v.key)).toEqual([
        ...qa.bugs.map((b) => b.key),
        'ALL_BUGS',
      ]);
      expect(request?.variants?.at(-1)?.replacements).toEqual(
        qa.bugs.flatMap((b) => b.replacements),
      );
    });

    it('READY_FOR_REVIEW when every bug is detected and ALL_BUGS starts; records detection', async () => {
      const { jobId, challengeId } = await generateQa();
      const request = lastQaRequest(t, challengeId);
      const res = await postRunnerResult(t.baseUrl, request.runId, qaRunnerResult(request, qa));
      expect(res.status).toBe(202);
      const detail = await getRoleChallenge(owner, orgId, jobId);
      expect(detail.status).toBe('READY_FOR_REVIEW');
      expect(detail.qa?.bugs.every((b) => b.detectedByReference === true)).toBe(true);
      expect(detail.validation).toMatchObject([{ purpose: 'VALIDATE_QA', ok: true }]);
      // Idempotente: la misma entrega otra vez no cambia nada.
      await postRunnerResult(t.baseUrl, request.runId, qaRunnerResult(request, qa));
      expect((await getRoleChallenge(owner, orgId, jobId)).status).toBe('READY_FOR_REVIEW');
    });

    it('a bug no test detects regenerates with that feedback', async () => {
      const { jobId, challengeId } = await generateQa();
      const request = lastQaRequest(t, challengeId);
      t.ai.calls.length = 0;
      await postRunnerResult(
        t.baseUrl,
        request.runId,
        qaRunnerResult(request, qa, { undetected: ['BUG-3'] }),
      );
      await t.queue.drain();
      const [row] = await sql<{ attempt: number; generation: number; lastFeedback: string }>(
        `SELECT attempt, generation, "lastFeedback" FROM "Challenge" WHERE id = $1`,
        [challengeId],
      );
      expect(row?.attempt).toBe(2);
      expect(row?.lastFeedback).toContain('BUG-3: no reference test fails with this bug');
      expect(t.ai.calls.filter((c) => c.task === 'challenge_gen_qa')).toHaveLength(1);
      // La nueva generación pide otra corrida y vuelve a VALIDATING con detección limpia.
      const detail = await getRoleChallenge(owner, orgId, jobId);
      expect(detail.status).toBe('VALIDATING');
      expect(detail.qa?.bugs.every((b) => b.detectedByReference === null)).toBe(true);
      expect(lastQaRequest(t, challengeId).runId).not.toBe(request.runId);
    });

    it('ALL_BUGS start_failed regenerates; after the last attempt the challenge is FAILED', async () => {
      const { jobId, challengeId } = await generateQa();
      for (let attempt = 1; attempt <= CHALLENGE_MAX_GENERATION_ATTEMPTS; attempt += 1) {
        const request = lastQaRequest(t, challengeId);
        await postRunnerResult(
          t.baseUrl,
          request.runId,
          qaRunnerResult(request, qa, { allBugsStartFails: true }),
        );
        await t.queue.drain();
      }
      const detail = await getRoleChallenge(owner, orgId, jobId);
      expect(detail).toMatchObject({ status: 'FAILED', failureReason: 'validation_failed' });
      const [row] = await sql<{ lastFeedback: string }>(
        `SELECT "lastFeedback" FROM "Challenge" WHERE id = $1`,
        [challengeId],
      );
      expect(row?.lastFeedback).toContain(
        'ALL_BUGS: the app with every bug applied does not start',
      );
    });

    it('ignores the result of a stale generation', async () => {
      const { jobId, challengeId } = await generateQa();
      const stale = lastQaRequest(t, challengeId);
      // El reclutador no puede regenerar en VALIDATING; se fuerza una generación nueva a mano.
      await sql(
        `UPDATE "Challenge" SET generation = generation + 1, status = 'FAILED' WHERE id = $1`,
        [challengeId],
      );
      const regenerated = await owner.post(`${base(jobId)}/generate`);
      expect(regenerated.status).toBe(202);
      await t.queue.drain();
      const fresh = lastQaRequest(t, challengeId);
      expect(fresh.runId).not.toBe(stale.runId);
      // El resultado viejo (todo en verde) se guarda pero no cambia el reto.
      await postRunnerResult(t.baseUrl, stale.runId, qaRunnerResult(stale, qa));
      const detail = await getRoleChallenge(owner, orgId, jobId);
      expect(detail.status).toBe('VALIDATING');
      expect(detail.qa?.bugs.every((b) => b.detectedByReference === null)).toBe(true);
      await postRunnerResult(t.baseUrl, fresh.runId, qaRunnerResult(fresh, qa));
      expect((await getRoleChallenge(owner, orgId, jobId)).status).toBe('READY_FOR_REVIEW');
    });

    it('a semantically invalid QA challenge regenerates without touching R2 or the runner', async () => {
      const job = await createJob(owner, orgId, QA_JOB);
      const broken = structuredClone(qa);
      const replacement = broken.bugs[0]?.replacements[0];
      if (replacement === undefined) throw new Error('sample without bugs');
      replacement.find = 'not in the file';
      t.ai.queue('challenge_gen_qa', () => broken);
      t.ai.respond('challenge_gen_qa', () => qa);
      const objects = storage.objects.size;
      const requests = t.runner.requests.length;
      const res = await owner.post(`${base(job.id)}/generate`);
      const { id } = challengeDetailWithRolesSchema.parse(await res.json());
      await t.queue.drain();
      const [row] = await sql<{ attempt: number; status: string }>(
        `SELECT attempt, status FROM "Challenge" WHERE id = $1`,
        [id],
      );
      expect(row).toEqual({ attempt: 2, status: 'VALIDATING' });
      // Solo la segunda generación (válida) guardó artefactos y pidió una corrida.
      expect(storage.objects.size - objects).toBe(4);
      expect(t.runner.requests.length - requests).toBe(1);
    });
  });

  describe('PRODUCT generation', () => {
    it('goes straight to READY_FOR_REVIEW without the runner; the recruiter sees the full case', async () => {
      const job = await createJob(owner, orgId, PRODUCT_JOB);
      const sample = await sampleProduct();
      t.ai.respond('challenge_gen_product', () => sample);
      const requests = t.runner.requests.length;
      const res = await owner.post(`${base(job.id)}/generate`);
      expect(res.status).toBe(202);
      expect(await res.json()).toMatchObject({ type: 'DELIVERABLE', template: 'PRODUCT' });
      await t.queue.drain();
      const detail = challengeDetailWithRolesSchema.parse(
        await getRoleChallenge(owner, orgId, job.id),
      );
      expect(detail).toMatchObject({
        status: 'READY_FOR_REVIEW',
        type: 'DELIVERABLE',
        title: sample.title,
        promptVersion: 'test-challenge-gen-product@1',
        qa: null,
        validation: [],
        stories: [],
      });
      expect(detail.product).toEqual(sample);
      expect(t.runner.requests.length).toBe(requests);
      const published = await owner.post(`${base(job.id)}/publish`);
      expect(published.status).toBe(200);
    });

    it('a rubric that does not add up to 100 regenerates with the rule as feedback', async () => {
      const job = await createJob(owner, orgId, PRODUCT_JOB);
      const sample = await sampleProduct();
      const broken = structuredClone(sample);
      const first = broken.rubric[0];
      if (first === undefined) throw new Error('rubric');
      first.weight += 10;
      t.ai.queue('challenge_gen_product', () => broken);
      t.ai.respond('challenge_gen_product', () => sample);
      const res = await owner.post(`${base(job.id)}/generate`);
      const { id } = challengeDetailWithRolesSchema.parse(await res.json());
      await t.queue.drain();
      const [row] = await sql<{ attempt: number; status: string; lastFeedback: string | null }>(
        `SELECT attempt, status, "lastFeedback" FROM "Challenge" WHERE id = $1`,
        [id],
      );
      expect(row).toMatchObject({ attempt: 2, status: 'READY_FOR_REVIEW', lastFeedback: null });
      const [log] = await sql<{ after: { reason: string } }>(
        `SELECT "after" FROM "AuditLog" WHERE "targetId" = $1 AND action = 'challenge.regenerating'`,
        [id],
      );
      expect(log?.after.reason).toBe('semantic_validation_failed');
    });

    it('a case in the wrong language for the job regenerates', async () => {
      const job = await createJob(owner, orgId, { ...PRODUCT_JOB, language: 'en' });
      const sample = await sampleProduct();
      t.ai.respond('challenge_gen_product', () => sample);
      const res = await owner.post(`${base(job.id)}/generate`);
      const { id } = challengeDetailWithRolesSchema.parse(await res.json());
      await t.queue.drain();
      const [row] = await sql<{ status: string; lastFeedback: string }>(
        `SELECT status, "lastFeedback" FROM "Challenge" WHERE id = $1`,
        [id],
      );
      expect(row?.status).toBe('FAILED');
      expect(row?.lastFeedback).toContain('must be written in English');
    });
  });

  describe('QA candidate repo', () => {
    it('is created from template-qa with the all-bugs app and CHALLENGE.md in one commit', async () => {
      const { candidate } = await setupRoleCandidate(t, owner, orgId, 'QA');
      const summary = (await (await candidate.get('/v1/candidate/interview')).json()) as {
        challenge: unknown;
      };
      expect(summary.challenge).toMatchObject({
        status: 'READY',
        challengeType: 'CODE',
        template: 'QA',
      });
      const username = `qa-${randomUUID().slice(0, 8)}`;
      expect((await candidate.post('/v1/candidate/challenge/github', { username })).status).toBe(
        200,
      );
      const started = await candidate.post('/v1/candidate/challenge/start');
      expect(started.status).toBe(200);
      expect(await started.json()).toMatchObject({ status: 'IN_PROGRESS' });

      const created = t.github.calls.filter((c) => c.op === 'createRepoFromTemplate').at(-1);
      expect(created).toMatchObject({ templateRepo: `${t.github.org}/template-qa` });
      const commit = t.github.calls.filter((c) => c.op === 'commitFiles').at(-1);
      if (commit?.op !== 'commitFiles') throw new Error('no commit');
      expect(commit.branch).toBe('main');
      const paths = commit.files.map((f) => f.path);
      expect(paths).toEqual([...qa.referenceApp.map((f) => f.path), 'CHALLENGE.md']);
      const pushed = commit.files.map((f) => f.content).join('\n');
      // La app trae TODAS las fallas; nunca la referencia, la lista de fallas ni los tests.
      for (const bug of qa.bugs) {
        for (const replacement of bug.replacements) expect(pushed).toContain(replacement.replace);
        expect(pushed).not.toContain(bug.description);
      }
      expect(pushed).not.toContain('title.length > 0 && title.length <= MAX_TITLE');
      expect(pushed).not.toContain('[HU-1][AC-1]');
      const markdown = commit.files.find((f) => f.path === 'CHALLENGE.md')?.content ?? '';
      expect(markdown).toContain('BUGS.md');
      expect(markdown).toContain('`tests/`');
      expect(markdown).toContain('fallas sembradas');
      // El commit de la App es la base: nunca cuenta como entrega.
      const [repo] = await sql<{ baseSha: string }>(
        `SELECT "baseSha" FROM "CandidateRepo" WHERE "githubUsername" = $1`,
        [username],
      );
      expect(repo?.baseSha).toMatch(/^[0-9a-f]{40}$/);
      expect(t.github.calls.some((c) => c.op === 'putFile' && c.repo === commit.repo)).toBe(false);
    });

    it('PRODUCT challenges are not reachable through the GitHub flow', async () => {
      const { candidate } = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
      expect((await candidate.get('/v1/candidate/challenge')).status).toBe(404);
      expect(
        (await candidate.post('/v1/candidate/challenge/github', { username: 'octo-dev' })).status,
      ).toBe(404);
      expect((await candidate.post('/v1/candidate/challenge/start')).status).toBe(404);
    });
  });
});
