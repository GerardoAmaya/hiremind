import {
  CHALLENGE_MAX_GENERATION_ATTEMPTS,
  challengeDetailSchema,
  runnerRequestSchema,
  type ChallengeDetail,
} from '@hiremind/shared';
import { decodeBundle, decryptHiddenTests, signBody } from '@hiremind/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createChallengeJob,
  getChallenge,
  lastRunnerRequests,
  postRunnerResult,
  publishChallenge,
  runnerResult,
  sampleGeneratedChallenge,
  SAMPLE_REFERENCE_MARKER,
  SAMPLE_TEST_CODE_MARKER,
} from '../test/challenge-fixtures.js';
import { MemoryStorageService } from '../storage/storage.service.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  TEST_HIDDEN_TESTS_KEY,
  TEST_RUNNER_SECRET,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

describe('challenge engine: generation and validation (e2e)', () => {
  let t: TestApp;
  let storage: MemoryStorageService;
  let owner: HttpClient;
  let orgId: string;

  const base = (jobId: string) => `/v1/orgs/${orgId}/jobs/${jobId}/challenge`;

  async function generate(jobId: string, client = owner): Promise<Response> {
    return client.post(`${base(jobId)}/generate`);
  }

  beforeAll(async () => {
    storage = new MemoryStorageService();
    t = await createTestApp({ storage });
    const registered = await registerOrg(t.baseUrl, 'Challenge Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  describe('anti-BOLA', () => {
    it('org B cannot read, generate or publish org A challenges; anonymous gets 401', async () => {
      const job = await createChallengeJob(owner, orgId);
      await publishChallenge(t, owner, orgId, job.id);
      const other = await registerOrg(t.baseUrl, 'Intruder Org');
      const otherOrg = other.session.organization.id;
      // Con su propio orgId en la ruta, la vacante ajena no existe (404, sin filtrar nada).
      for (const path of ['', '/generate', '/publish']) {
        const res =
          path === ''
            ? await other.client.get(`/v1/orgs/${otherOrg}/jobs/${job.id}/challenge`)
            : await other.client.post(`/v1/orgs/${otherOrg}/jobs/${job.id}/challenge${path}`);
        expect(res.status).toBe(404);
      }
      // Con el orgId ajeno en la ruta, el guard de membresía corta antes.
      const cross = await other.client.get(base(job.id));
      expect(cross.status).toBe(403);
      expect((await new HttpClient(t.baseUrl).get(base(job.id))).status).toBe(401);
      const rows = await sql<{ n: string }>(
        `SELECT count(*) AS n FROM "Challenge" WHERE "organizationId" = $1`,
        [otherOrg],
      );
      expect(rows[0]?.n).toBe('0');
    });

    it('RLS hides challenges, runs and repos from the app role without org context', async () => {
      await withPg(TEST_DB.appUrl, async (pg) => {
        for (const table of ['Challenge', 'ChallengeRun', 'CandidateRepo', 'PushEvent']) {
          const { rows } = await pg.query<{ n: string }>(`SELECT count(*) AS n FROM "${table}"`);
          expect({ table, n: rows[0]?.n }).toEqual({ table, n: '0' });
        }
        await expect(pg.query('SELECT * FROM "WebhookDelivery"')).rejects.toThrow();
      });
    });
  });

  describe('generation', () => {
    it('generates, encrypts the tests, validates in the runner and publishes', async () => {
      const job = await createChallengeJob(owner, orgId);
      t.ai.respond('challenge_gen', () => sampleGeneratedChallenge());
      const res = await generate(job.id);
      expect(res.status).toBe(202);
      const accepted = challengeDetailSchema.parse(await res.json());
      expect(accepted).toMatchObject({
        status: 'GENERATING',
        attempt: 1,
        type: 'CODE',
        template: 'API',
      });
      await t.queue.drain();

      const validating = await getChallenge(owner, orgId, job.id);
      expect(validating.status).toBe('VALIDATING');
      expect(validating.stories.map((s) => s.key)).toEqual(['HU-1', 'HU-2', 'HU-3']);
      expect(validating.hiddenTestNames).toHaveLength(4);
      expect(validating.promptVersion).toBe('test-challenge-gen@1');
      expect(validating.validation.map((v) => [v.purpose, v.outcome])).toEqual([
        ['VALIDATE_REFERENCE', 'pending'],
        ['VALIDATE_TEMPLATE', 'pending'],
      ]);

      // Tests cifrados con AAD = id del reto; la solución y la plantilla como paquetes.
      const [row] = await sql<{
        testsKey: string;
        referenceKey: string;
        templateKey: string;
        model: string;
      }>(
        `SELECT "testsKey", "referenceKey", "templateKey", "model" FROM "Challenge" WHERE id = $1`,
        [accepted.id],
      );
      if (row === undefined) throw new Error('missing row');
      const blob = Buffer.from(storage.objects.get(row.testsKey)?.body ?? []).toString('utf8');
      expect(blob.startsWith('hm1.')).toBe(true);
      expect(blob).not.toContain('CHALLENGE_BASE_URL');
      const tests = decryptHiddenTests(blob, TEST_HIDDEN_TESTS_KEY, accepted.id);
      expect(tests.map((f) => f.path)).toEqual(['hu-1.test.ts', 'hu-2-3.test.ts']);
      expect(() => decryptHiddenTests(blob, TEST_HIDDEN_TESTS_KEY, job.id)).toThrow();
      const reference = decodeBundle(
        Buffer.from(storage.objects.get(row.referenceKey)?.body ?? []),
      );
      expect(reference.map((f) => f.path)).toEqual(['src/server.ts', 'src/routes/tasks.ts']);
      expect(decodeBundle(Buffer.from(storage.objects.get(row.templateKey)?.body ?? []))).toEqual(
        [],
      );

      // El runner recibe solo URLs firmadas y el callback: nada de secretos.
      const runs = lastRunnerRequests(t, accepted.id);
      for (const request of [runs.reference, runs.template]) {
        expect(runnerRequestSchema.parse(request)).toEqual(request);
        const text = JSON.stringify(request);
        expect(text).not.toContain(TEST_HIDDEN_TESTS_KEY);
        expect(text).not.toContain(TEST_RUNNER_SECRET);
        expect(request.callbackUrl).toMatch(
          new RegExp(`/internal/v1/runner/runs/${request.runId}/result$`),
        );
      }
      expect(runs.reference.workspace).toMatchObject({ kind: 'bundle' });

      for (const [request, mode] of [
        [runs.reference, 'all_pass'],
        [runs.template, 'all_fail'],
      ] as const) {
        expect(
          (await postRunnerResult(t.baseUrl, request.runId, runnerResult(request, mode))).status,
        ).toBe(202);
      }
      const ready = await getChallenge(owner, orgId, job.id);
      expect(ready.status).toBe('READY_FOR_REVIEW');
      expect(ready.validation.every((v) => v.ok === true && v.outcome === 'completed')).toBe(true);

      // La vista del reclutador nunca trae el código de los tests ni la solución.
      const raw = JSON.stringify(ready);
      expect(raw).not.toContain(SAMPLE_TEST_CODE_MARKER);
      expect(raw).not.toContain(SAMPLE_REFERENCE_MARKER);
      expect(raw).not.toContain(row.testsKey);

      const published = await owner.post(`${base(job.id)}/publish`);
      expect(published.status).toBe(200);
      expect(((await published.json()) as ChallengeDetail).status).toBe('PUBLISHED');
      expect((await owner.post(`${base(job.id)}/publish`)).status).toBe(409);
      expect((await generate(job.id)).status).toBe(409);

      const calls = await sql<{ promptRef: string; task: string }>(
        `SELECT "promptRef", task FROM "AiCall" WHERE "organizationId" = $1 AND task = 'challenge_gen'`,
        [orgId],
      );
      expect(calls.some((c) => c.promptRef === 'test-challenge-gen@1')).toBe(true);
    });

    it('returns 404 before any generation and 409 while one is in progress', async () => {
      const job = await createChallengeJob(owner, orgId);
      expect((await owner.get(base(job.id))).status).toBe(404);
      t.ai.respond('challenge_gen', () => sampleGeneratedChallenge());
      expect((await generate(job.id)).status).toBe(202);
      expect((await generate(job.id)).status).toBe(409);
      await t.queue.drain();
      expect((await generate(job.id)).status).toBe(409); // VALIDATING
      expect((await owner.post(`${base(job.id)}/publish`)).status).toBe(409);
    });

    it('a validation that never reports back times out into FAILED and can be regenerated', async () => {
      const job = await createChallengeJob(owner, orgId);
      t.ai.respond('challenge_gen', () => sampleGeneratedChallenge());
      expect((await generate(job.id)).status).toBe(202);
      await t.queue.drain();
      expect((await getChallenge(owner, orgId, job.id)).status).toBe('VALIDATING');
      // Reciente: sigue en curso. Sin novedades desde hace más del tope: se da por perdida.
      await sql(
        `UPDATE "Challenge" SET "updatedAt" = now() - interval '2 hours' WHERE "jobId" = $1`,
        [job.id],
      );
      const failed = await getChallenge(owner, orgId, job.id);
      expect(failed).toMatchObject({ status: 'FAILED', failureReason: 'runner_timeout' });
      expect((await generate(job.id)).status).toBe(202);
      // La generación nueva se procesa aquí: si quedara en cola, consumiría la respuesta de IA
      // que prepara la prueba siguiente.
      await t.queue.drain();
    });

    it('feeds semantic validation errors back to the AI and retries', async () => {
      const job = await createChallengeJob(owner, orgId);
      const prompts: string[] = [];
      const bad = sampleGeneratedChallenge();
      bad.hiddenTests = [
        {
          path: 'hu-1.test.ts',
          content: (bad.hiddenTests[0]?.content ?? '').replace('[HU-1][AC-2] rejects', 'rejects'),
        },
        ...bad.hiddenTests.slice(1),
      ];
      t.ai.queue(
        'challenge_gen',
        (req) => {
          prompts.push(req.user);
          return bad;
        },
        (req) => {
          prompts.push(req.user);
          return sampleGeneratedChallenge();
        },
      );
      expect((await generate(job.id)).status).toBe(202);
      await t.queue.drain();
      const detail = await getChallenge(owner, orgId, job.id);
      expect(detail).toMatchObject({ status: 'VALIDATING', attempt: 2 });
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).not.toContain('broke these rules');
      expect(prompts[1]).toContain('must start with [HU-n][AC-m]');
      expect(prompts[1]).toContain('HU-1/AC-2 has no hidden test');
    });

    it('regenerates when the reference fails or the template passes, then FAILED after max attempts', async () => {
      const job = await createChallengeJob(owner, orgId);
      const prompts: string[] = [];
      t.ai.respond('challenge_gen', (req) => {
        prompts.push(req.user);
        return sampleGeneratedChallenge();
      });
      const { id } = (await (await generate(job.id)).json()) as ChallengeDetail;
      await t.queue.drain();

      // Intento 1: la referencia falla un test -> regenera con ese diagnóstico.
      let runs = lastRunnerRequests(t, id);
      await postRunnerResult(
        t.baseUrl,
        runs.reference.runId,
        runnerResult(runs.reference, 'one_fails'),
      );
      await postRunnerResult(
        t.baseUrl,
        runs.template.runId,
        runnerResult(runs.template, 'all_fail'),
      );
      await t.queue.drain();
      let detail = await getChallenge(owner, orgId, job.id);
      expect(detail).toMatchObject({ status: 'VALIDATING', attempt: 2 });
      expect(prompts[1]).toContain('reference solution fails "[HU-1][AC-1] creates a task"');
      expect(prompts[1]).toContain('expected 201, got 500');

      // Intento 2: la plantilla vacía ya pasa un test -> regenera.
      runs = lastRunnerRequests(t, id);
      await postRunnerResult(
        t.baseUrl,
        runs.reference.runId,
        runnerResult(runs.reference, 'all_pass'),
      );
      await postRunnerResult(
        t.baseUrl,
        runs.template.runId,
        runnerResult(runs.template, 'one_passes'),
      );
      await t.queue.drain();
      detail = await getChallenge(owner, orgId, job.id);
      expect(detail).toMatchObject({ status: 'VALIDATING', attempt: 3 });
      expect(prompts[2]).toContain('empty template already passes');

      // Intento 3 (el último): el runner no pudo arrancar -> FAILED.
      runs = lastRunnerRequests(t, id);
      await postRunnerResult(
        t.baseUrl,
        runs.reference.runId,
        runnerResult(runs.reference, 'error'),
      );
      await postRunnerResult(
        t.baseUrl,
        runs.template.runId,
        runnerResult(runs.template, 'all_fail'),
      );
      await t.queue.drain();
      detail = await getChallenge(owner, orgId, job.id);
      expect(detail).toMatchObject({
        status: 'FAILED',
        attempt: CHALLENGE_MAX_GENERATION_ATTEMPTS,
        failureReason: 'validation_failed',
      });
      expect(prompts).toHaveLength(CHALLENGE_MAX_GENERATION_ATTEMPTS);

      // Un reto FAILED se puede volver a generar (intento 1 de nuevo).
      const again = await generate(job.id);
      expect(again.status).toBe(202);
      expect(((await again.json()) as ChallengeDetail).attempt).toBe(1);
      await t.queue.drain();
    });

    it('FAILED with a controlled reason when the AI quota or provider fails', async () => {
      const job = await createChallengeJob(owner, orgId);
      t.ai.respond('challenge_gen', () => {
        throw new (class extends Error {})('boom');
      });
      expect((await generate(job.id)).status).toBe(202);
      await t.queue.drain();
      const detail = await getChallenge(owner, orgId, job.id);
      expect(detail.status).toBe('FAILED');
      expect(detail.failureReason).toBe('internal_error');
    });
  });

  describe('runner callback', () => {
    let job: { id: string };
    let challengeId: string;

    beforeAll(async () => {
      job = await createChallengeJob(owner, orgId);
      t.ai.respond('challenge_gen', () => sampleGeneratedChallenge());
      challengeId = ((await (await generate(job.id)).json()) as ChallengeDetail).id;
      await t.queue.drain();
    });

    it('rejects a bad, missing or replayed-with-another-body signature', async () => {
      const { reference } = lastRunnerRequests(t, challengeId);
      const body = runnerResult(reference, 'all_pass');
      expect(
        (await postRunnerResult(t.baseUrl, reference.runId, body, { signature: null })).status,
      ).toBe(401);
      expect(
        (await postRunnerResult(t.baseUrl, reference.runId, body, { secret: 'x'.repeat(40) }))
          .status,
      ).toBe(401);
      const signedOther = signBody(
        TEST_RUNNER_SECRET,
        JSON.stringify({ ...body, logTail: 'other' }),
      );
      expect(
        (await postRunnerResult(t.baseUrl, reference.runId, body, { signature: signedOther }))
          .status,
      ).toBe(401);
      const old = signBody(
        TEST_RUNNER_SECRET,
        JSON.stringify(body),
        Math.floor(Date.now() / 1000) - 3600,
      );
      expect(
        (await postRunnerResult(t.baseUrl, reference.runId, body, { signature: old })).status,
      ).toBe(401);
      // Firma válida pero runId distinto al de la ruta, o corrida inexistente.
      const mismatch = { ...body, runId: '00000000-0000-7000-8000-000000000999' };
      expect((await postRunnerResult(t.baseUrl, reference.runId, mismatch)).status).toBe(400);
      expect((await postRunnerResult(t.baseUrl, mismatch.runId, mismatch)).status).toBe(404);
      expect(
        (await postRunnerResult(t.baseUrl, reference.runId, { runId: reference.runId })).status,
      ).toBe(400);
      const detail = await getChallenge(owner, orgId, job.id);
      expect(detail.validation.every((v) => v.outcome === 'pending')).toBe(true);
    });

    it('is idempotent and discards results from stale generations', async () => {
      const first = lastRunnerRequests(t, challengeId);
      // La referencia falla: se regenera y la generación 1 queda vieja.
      expect(
        (
          await postRunnerResult(
            t.baseUrl,
            first.reference.runId,
            runnerResult(first.reference, 'one_fails'),
          )
        ).status,
      ).toBe(202);
      // Reentrega del mismo resultado (o uno distinto) para la misma corrida: no cambia nada.
      expect(
        (
          await postRunnerResult(
            t.baseUrl,
            first.reference.runId,
            runnerResult(first.reference, 'all_pass'),
          )
        ).status,
      ).toBe(202);
      const [run] = await sql<{ ok: boolean; passed: number }>(
        `SELECT ok, passed FROM "ChallengeRun" WHERE id = $1`,
        [first.reference.runId],
      );
      expect(run).toEqual({ ok: false, passed: 3 });
      await postRunnerResult(
        t.baseUrl,
        first.template.runId,
        runnerResult(first.template, 'all_fail'),
      );
      await t.queue.drain();
      let detail = await getChallenge(owner, orgId, job.id);
      expect(detail).toMatchObject({ status: 'VALIDATING', attempt: 2 });

      // Llega tarde otro resultado de la generación vieja: se guarda pero no mueve el estado.
      const second = lastRunnerRequests(t, challengeId);
      expect(second.reference.runId).not.toBe(first.reference.runId);
      await postRunnerResult(
        t.baseUrl,
        second.reference.runId,
        runnerResult(second.reference, 'all_pass'),
      );
      detail = await getChallenge(owner, orgId, job.id);
      expect(detail.status).toBe('VALIDATING');
      await postRunnerResult(
        t.baseUrl,
        second.template.runId,
        runnerResult(second.template, 'all_fail'),
      );
      detail = await getChallenge(owner, orgId, job.id);
      expect(detail.status).toBe('READY_FOR_REVIEW');
      // El resultado viejo repetido no la regresa a VALIDATING ni dispara otra generación.
      await postRunnerResult(
        t.baseUrl,
        first.template.runId,
        runnerResult(first.template, 'one_passes'),
      );
      await t.queue.drain();
      expect((await getChallenge(owner, orgId, job.id)).status).toBe('READY_FOR_REVIEW');
    });

    it('marks a run as error when the runner can never report it (CLI exit 2/3)', async () => {
      const other = await createChallengeJob(owner, orgId);
      const id = ((await (await generate(other.id)).json()) as ChallengeDetail).id;
      await t.queue.drain();
      const runs = lastRunnerRequests(t, id);
      await t.runner.simulateUndeliverable(runs.reference.runId, 'runner_rejected');
      await t.runner.simulateUndeliverable(runs.template.runId, 'runner_undeliverable');
      await t.queue.drain();
      const [run] = await sql<{ outcome: string; ok: boolean }>(
        `SELECT outcome, ok FROM "ChallengeRun" WHERE id = $1`,
        [runs.reference.runId],
      );
      expect(run).toEqual({ outcome: 'ERROR', ok: false });
      // Cuenta como intento fallido: se regenera con diagnóstico.
      expect((await getChallenge(owner, orgId, other.id)).attempt).toBe(2);
    });
  });
});

describe('challenge engine: quotas and configuration (e2e)', () => {
  it('enforces the per-org daily generation quota (429 quota_exceeded)', async () => {
    const t = await createTestApp({ env: { ORG_CHALLENGE_GENERATIONS_PER_DAY: 1 } });
    try {
      const { client, session } = await registerOrg(t.baseUrl, 'Quota Org');
      const orgId = session.organization.id;
      t.ai.respond('challenge_gen', () => {
        throw new Error('down');
      });
      const first = await createChallengeJob(client, orgId);
      expect(
        (await client.post(`/v1/orgs/${orgId}/jobs/${first.id}/challenge/generate`)).status,
      ).toBe(202);
      await t.queue.drain();
      const second = await createChallengeJob(client, orgId);
      const res = await client.post(`/v1/orgs/${orgId}/jobs/${second.id}/challenge/generate`);
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ error: 'quota_exceeded' });
    } finally {
      await t.close();
    }
  });

  it('answers 503 when the engine is not configured and still boots', async () => {
    const t = await createTestApp({ env: { RUNNER_SHARED_SECRET: undefined } });
    try {
      const { client, session } = await registerOrg(t.baseUrl, 'Unconfigured Org');
      const orgId = session.organization.id;
      const job = await createChallengeJob(client, orgId);
      const res = await client.post(`/v1/orgs/${orgId}/jobs/${job.id}/challenge/generate`);
      expect(res.status).toBe(503);
      // Sin secreto, ningún resultado del runner se acepta.
      const callback = await postRunnerResult(t.baseUrl, '00000000-0000-7000-8000-000000000001', {
        runId: '00000000-0000-7000-8000-000000000001',
      });
      expect(callback.status).toBe(401);
    } finally {
      await t.close();
    }
  });
});
