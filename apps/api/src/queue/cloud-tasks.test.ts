import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { testEnv } from '../test/test-app.js';
import {
  CLOUD_TASKS_API,
  CloudTasksError,
  CloudTasksJobQueue,
  createJobQueue,
  METADATA_TOKEN_URL,
} from './cloud-tasks.js';
import { InlineJobQueue, type JobDefinition } from './job-queue.js';

const QUEUE = 'projects/hm-test/locations/us-central1/queues/jobs';
const SA = 'cloud-tasks@hm-test.iam.gserviceaccount.com';
const PUBLIC_URL = 'https://api.example.run.app';

interface Call {
  url: string;
  init: RequestInit;
}

/** fetch falso: metadatos y Cloud Tasks con respuestas guionadas. */
function fakeFetch(createStatus = 200) {
  const calls: Call[] = [];
  const fn = vi.fn((input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (url === METADATA_TOKEN_URL) {
      return Promise.resolve(Response.json({ access_token: 'ya29.test-token', expires_in: 3600 }));
    }
    return Promise.resolve(new Response('{}', { status: createStatus }));
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

function definition(route?: string): JobDefinition<{ id: string }> & { handled: string[] } {
  const handled: string[] = [];
  return {
    name: 'demo',
    attempts: 3,
    ...(route === undefined ? {} : { route, schema: z.strictObject({ id: z.string() }) }),
    handle: (payload) => {
      handled.push(payload.id);
      return Promise.resolve();
    },
    isRetryable: () => true,
    onFailure: () => Promise.resolve(),
    handled,
  };
}

describe('CloudTasksJobQueue', () => {
  it('creates an HTTP task with OIDC token, base64 body and a deterministic name', async () => {
    const { fn, calls } = fakeFetch();
    const queue = new CloudTasksJobQueue({
      queue: QUEUE,
      serviceAccountEmail: SA,
      publicUrl: PUBLIC_URL,
      fetch: fn,
    });
    queue.register(definition('evaluate-demo'));
    await queue.enqueue('demo', { id: 'r1' }, { dedupeKey: 'eval-r1-0' });

    expect(calls[0]?.url).toBe(METADATA_TOKEN_URL);
    expect(calls[0]?.init.headers).toEqual({ 'Metadata-Flavor': 'Google' });
    const create = calls[1];
    expect(create?.url).toBe(`${CLOUD_TASKS_API}/${QUEUE}/tasks`);
    expect((create?.init.headers as Record<string, string>).authorization).toBe(
      'Bearer ya29.test-token',
    );
    const body = JSON.parse(typeof create?.init.body === 'string' ? create.init.body : '{}') as {
      task: {
        name: string;
        httpRequest: { url: string; body: string; oidcToken: unknown; httpMethod: string };
      };
    };
    expect(body.task.name).toBe(`${QUEUE}/tasks/eval-r1-0`);
    expect(body.task.httpRequest).toMatchObject({
      httpMethod: 'POST',
      url: `${PUBLIC_URL}/internal/v1/jobs/evaluate-demo`,
      oidcToken: { serviceAccountEmail: SA, audience: PUBLIC_URL },
    });
    expect(JSON.parse(Buffer.from(body.task.httpRequest.body, 'base64').toString('utf8'))).toEqual({
      id: 'r1',
    });
    expect(create?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends runAt as the task scheduleTime (F4: close the challenge at the deadline)', async () => {
    const { fn, calls } = fakeFetch();
    const queue = new CloudTasksJobQueue({
      queue: QUEUE,
      serviceAccountEmail: SA,
      publicUrl: PUBLIC_URL,
      fetch: fn,
    });
    queue.register(definition('close-demo'));
    const runAt = new Date('2030-01-01T10:00:00.000Z');
    await queue.enqueue('demo', { id: 'r1' }, { dedupeKey: 'close-r1', runAt });
    const body = JSON.parse(calls[1]?.init.body as string) as { task: { scheduleTime?: string } };
    expect(body.task.scheduleTime).toBe('2030-01-01T10:00:00.000Z');
    await queue.enqueue('demo', { id: 'r2' });
    const plain = JSON.parse(calls[2]?.init.body as string) as { task: { scheduleTime?: string } };
    expect(plain.task.scheduleTime).toBeUndefined();
  });

  it('caches the access token and treats 409 (duplicate task) as success', async () => {
    const { fn, calls } = fakeFetch(409);
    const queue = new CloudTasksJobQueue({
      queue: QUEUE,
      serviceAccountEmail: SA,
      publicUrl: PUBLIC_URL,
      fetch: fn,
    });
    queue.register(definition('evaluate-demo'));
    await queue.enqueue('demo', { id: 'r1' }, { dedupeKey: 'eval-r1-0' });
    await queue.enqueue('demo', { id: 'r1' }, { dedupeKey: 'eval-r1-0' });
    expect(calls.filter((c) => c.url === METADATA_TOKEN_URL)).toHaveLength(1);
  });

  it('fails with a controlled error on other statuses and rejects bad dedupe keys', async () => {
    const { fn } = fakeFetch(500);
    const queue = new CloudTasksJobQueue({
      queue: QUEUE,
      serviceAccountEmail: SA,
      publicUrl: PUBLIC_URL,
      fetch: fn,
    });
    queue.register(definition('evaluate-demo'));
    await expect(queue.enqueue('demo', { id: 'r1' })).rejects.toBeInstanceOf(CloudTasksError);
    await expect(queue.enqueue('demo', { id: 'r1' }, { dedupeKey: '../x' })).rejects.toThrow(
      /dedupe/,
    );
  });

  it('runs jobs without a route in the process', async () => {
    const { fn, calls } = fakeFetch();
    const queue = new CloudTasksJobQueue({
      queue: QUEUE,
      serviceAccountEmail: SA,
      publicUrl: PUBLIC_URL,
      fetch: fn,
    });
    const def = definition();
    queue.register(def);
    await queue.enqueue('demo', { id: 'local' });
    await queue.onModuleDestroy();
    expect(def.handled).toEqual(['local']);
    expect(calls).toHaveLength(0);
  });

  it('requires a payload schema for routed jobs', () => {
    const queue = new InlineJobQueue();
    expect(() => {
      queue.register({ ...definition(), route: 'x' });
    }).toThrow(/schema/);
  });
});

describe('createJobQueue', () => {
  it('uses the inline queue without CLOUD_TASKS_QUEUE', () => {
    const queue = createJobQueue(testEnv());
    expect(queue).toBeInstanceOf(InlineJobQueue);
    expect(queue.dispatchesOverHttp).toBe(false);
  });

  it('requires the service account and the public URL with Cloud Tasks', () => {
    expect(() => createJobQueue(testEnv({ CLOUD_TASKS_QUEUE: QUEUE }))).toThrow(
      /CLOUD_TASKS_SA_EMAIL/,
    );
    const queue = createJobQueue(
      testEnv({ CLOUD_TASKS_QUEUE: QUEUE, CLOUD_TASKS_SA_EMAIL: SA, API_PUBLIC_URL: PUBLIC_URL }),
    );
    expect(queue).toBeInstanceOf(CloudTasksJobQueue);
    expect(queue.dispatchesOverHttp).toBe(true);
  });
});
