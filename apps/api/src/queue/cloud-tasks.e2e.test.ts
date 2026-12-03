import { AiError } from '@hiremind/ai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSession, sampleEvaluation, setupCandidate } from '../test/behavioral-fixtures.js';
import { SAMPLE_PROFILE } from '../test/fake-ai.js';
import { createTestApp, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { CloudTasksTokenVerifier } from './cloud-tasks-oidc.js';
import { CloudTasksJobQueue, METADATA_TOKEN_URL } from './cloud-tasks.js';

const VALID_TOKEN = 'valid-oidc-token-for-tests-0123456789';
const ROUTE = '/internal/v1/jobs/evaluate-behavioral-round';

/** Doble del verificador OIDC: solo acepta un token fijo. */
class FakeVerifier extends CloudTasksTokenVerifier {
  verify(token: string): Promise<boolean> {
    return Promise.resolve(token === VALID_TOKEN);
  }
}

interface CreatedTask {
  name: string;
  payload: { organizationId: string; roundId: string };
}

describe('Cloud Tasks job route (e2e)', () => {
  let t: TestApp;
  let orgId: string;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  const tasks: CreatedTask[] = [];

  const fakeFetch = ((input: string | URL | Request, init: RequestInit = {}) => {
    if (input === METADATA_TOKEN_URL) {
      return Promise.resolve(
        Response.json({ access_token: 'ya29.fake-access-token', expires_in: 3600 }),
      );
    }
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      task: { name: string; httpRequest: { body: string } };
    };
    tasks.push({
      name: body.task.name,
      payload: JSON.parse(
        Buffer.from(body.task.httpRequest.body, 'base64').toString('utf8'),
      ) as CreatedTask['payload'],
    });
    return Promise.resolve(new Response('{}', { status: 200 }));
  }) as typeof fetch;

  function deliver(payload: unknown, options: { token?: string; retries?: number } = {}) {
    return fetch(`${t.baseUrl}${ROUTE}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.token ?? VALID_TOKEN}`,
        'x-cloudtasks-taskretrycount': String(options.retries ?? 0),
      },
      body: JSON.stringify(payload),
    });
  }

  async function roundStatus(roundId: string): Promise<string | undefined> {
    return withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ status: string }>(
        'SELECT status FROM "Round" WHERE id = $1',
        [roundId],
      );
      return rows[0]?.status;
    });
  }

  beforeAll(async () => {
    t = await createTestApp({
      jobQueue: new CloudTasksJobQueue({
        queue: 'projects/hm-test/locations/us-central1/queues/jobs',
        serviceAccountEmail: 'tasks@hm-test.iam.gserviceaccount.com',
        publicUrl: 'https://api.example.run.app',
        fetch: fakeFetch,
      }),
      cloudTasksVerifier: new FakeVerifier(),
    });
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
    owner = await registerOrg(t.baseUrl, 'Tasks Org');
    orgId = owner.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('closing a round creates a deduplicated task; delivering it evaluates the round', async () => {
    const { candidate } = await setupCandidate(t, owner.client, orgId);
    const redeemed = await runSession(t, candidate, {
      segments: [{ speaker: 'candidate', text: 'Lideré la migración.', startMs: 0, endMs: 1 }],
    });
    const task = tasks.at(-1);
    expect(task).toEqual({
      name: `projects/hm-test/locations/us-central1/queues/jobs/tasks/eval-${redeemed.roundId}-0`,
      payload: { organizationId: orgId, roundId: redeemed.roundId },
    });

    // Sin token válido no pasa.
    expect((await deliver(task?.payload, { token: 'x'.repeat(30) })).status).toBe(401);
    expect(
      (
        await fetch(`${t.baseUrl}${ROUTE}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(task?.payload),
        })
      ).status,
    ).toBe(401);

    t.ai.respond('behavioral_eval', () =>
      sampleEvaluation({ ownership: { index: 0, quote: 'Lideré la migración', score: 5 } }),
    );
    expect((await deliver(task?.payload)).status).toBe(204);
    expect(await roundStatus(redeemed.roundId)).toBe('EVALUATED');
    // Reentrega (Cloud Tasks es at-least-once): idempotente.
    expect((await deliver(task?.payload)).status).toBe(204);
    // Payload fuera de la lista blanca: se descarta sin reintentos.
    expect((await deliver({ organizationId: orgId, roundId: redeemed.roundId, x: 1 })).status).toBe(
      204,
    );
  });

  it('answers 503 on transient failures and marks FAILED on the last attempt', async () => {
    const { candidate } = await setupCandidate(t, owner.client, orgId);
    const redeemed = await runSession(t, candidate, {
      segments: [{ speaker: 'candidate', text: 'Hola.', startMs: 0, endMs: 1 }],
    });
    t.ai.respond('behavioral_eval', () => {
      throw new AiError('provider_unavailable', 'down');
    });
    const payload = { organizationId: orgId, roundId: redeemed.roundId };
    expect((await deliver(payload, { retries: 0 })).status).toBe(503);
    expect(await roundStatus(redeemed.roundId)).toBe('EVALUATING');
    expect((await deliver(payload, { retries: 2 })).status).toBe(204);
    expect(await roundStatus(redeemed.roundId)).toBe('FAILED');
  });
});
