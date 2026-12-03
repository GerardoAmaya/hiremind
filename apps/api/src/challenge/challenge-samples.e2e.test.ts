import { decodeBundle, decryptHiddenTests } from '@hiremind/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getChallenge, lastRunnerRequests, postRunnerResult } from '../test/challenge-fixtures.js';
import { createJob } from '../test/hiring-fixtures.js';
import { MemoryStorageService } from '../storage/storage.service.js';
import {
  createTestApp,
  registerOrg,
  TEST_HIDDEN_TESTS_KEY,
  type HttpClient,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { hiddenTestNames } from './challenge-validation.js';
import { loadSampleChallenge } from './challenge-samples.js';

describe('challenge generation from runner samples (CHALLENGE_GEN_SOURCE=fixture, e2e)', () => {
  let t: TestApp;
  let storage: MemoryStorageService;
  let owner: HttpClient;
  let orgId: string;

  beforeAll(async () => {
    storage = new MemoryStorageService();
    t = await createTestApp({ storage, env: { CHALLENGE_GEN_SOURCE: 'fixture' } });
    const registered = await registerOrg(t.baseUrl, 'Sample Challenge Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  for (const template of ['API', 'FULLSTACK'] as const) {
    it(`${template}: uses the sample without calling the AI and validates it through the runner`, async () => {
      const sample = await loadSampleChallenge(template);
      const job = await createJob(owner, orgId, { title: `Sample ${template}`, template });
      const res = await owner.post(`/v1/orgs/${orgId}/jobs/${job.id}/challenge/generate`);
      expect(res.status).toBe(202);
      await t.queue.drain();

      const validating = await getChallenge(owner, orgId, job.id);
      expect(validating).toMatchObject({ status: 'VALIDATING', template, title: sample.title });
      expect(validating.promptVersion).toBe(
        template === 'API' ? 'fixture:sample-api' : 'fixture:sample-fullstack',
      );
      expect(t.ai.calls.filter((c) => c.task === 'challenge_gen')).toHaveLength(0);

      const [row] = await withPg(TEST_DB.migrationUrl, async (pg) => {
        const result = await pg.query<{ id: string; testsKey: string; referenceKey: string }>(
          `SELECT id, "testsKey", "referenceKey" FROM "Challenge" WHERE "jobId" = $1`,
          [job.id],
        );
        return result.rows;
      });
      if (row === undefined) throw new Error('missing challenge');
      const tests = decryptHiddenTests(
        Buffer.from(storage.objects.get(row.testsKey)?.body ?? []).toString('utf8'),
        TEST_HIDDEN_TESTS_KEY,
        row.id,
      );
      expect(tests.map((f) => f.path)).toEqual(sample.hiddenTests.map((f) => f.path));
      expect(
        tests.every((f) => f.path.endsWith(template === 'API' ? '.test.ts' : '.spec.ts')),
      ).toBe(true);
      const reference = decodeBundle(
        Buffer.from(storage.objects.get(row.referenceKey)?.body ?? []),
      );
      expect(reference.map((f) => f.path)).toEqual(sample.referenceSolution.map((f) => f.path));

      // El runner recibe la plantilla correcta; con ambos resultados en verde queda listo.
      const runs = lastRunnerRequests(t, row.id);
      expect(runs.reference.template).toBe(template);
      const names = hiddenTestNames(sample.hiddenTests);
      for (const [request, status] of [
        [runs.reference, 'passed'],
        [runs.template, 'failed'],
      ] as const) {
        const posted = await postRunnerResult(t.baseUrl, request.runId, {
          runId: request.runId,
          outcome: 'completed',
          tests: names.map((n) => ({ ...n, status, durationMs: 5 })),
          durationMs: 1_000,
          logTail: 'ok',
        });
        expect(posted.status).toBe(202);
      }
      expect((await getChallenge(owner, orgId, job.id)).status).toBe('READY_FOR_REVIEW');
    });
  }
});
