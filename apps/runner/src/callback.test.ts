import type { RunnerResult } from '@hiremind/shared';
import { verifyBodySignature } from '@hiremind/shared/node';
import { describe, expect, it, vi } from 'vitest';
import { CallbackError, postResult, SIGNATURE_HEADER } from './callback.js';

const SECRET = 'x'.repeat(32);
const result: RunnerResult = {
  runId: '0b9f0a52-3a0e-4d8e-9a43-6a2b1f3c9d10',
  outcome: 'completed',
  tests: [],
  durationMs: 10,
  logTail: 'ok',
};

function fakeFetch(statuses: (number | 'throw')[]) {
  const calls: { headers: Record<string, string>; body: string }[] = [];
  const impl = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      headers: init?.headers as Record<string, string>,
      body: typeof init?.body === 'string' ? init.body : '',
    });
    const next = statuses.shift() ?? 500;
    if (next === 'throw') return Promise.reject(new Error('ECONNRESET'));
    return Promise.resolve(new Response(null, { status: next }));
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const noSleep = () => Promise.resolve();

describe('postResult', () => {
  it('signs the raw body with RUNNER_SHARED_SECRET', async () => {
    const { impl, calls } = fakeFetch([202]);
    await postResult('https://api/cb', result, SECRET, { fetchImpl: impl, sleep: noSleep });
    const call = calls[0];
    expect(call).toBeDefined();
    expect(JSON.parse(call?.body ?? '')).toEqual(result);
    expect(verifyBodySignature(SECRET, call?.body ?? '', call?.headers[SIGNATURE_HEADER])).toBe(
      true,
    );
  });

  it('retries on network errors and 5xx with backoff', async () => {
    const { impl, calls } = fakeFetch(['throw', 503, 202]);
    const sleep = vi.fn<(ms: number) => Promise<void>>(noSleep);
    await postResult('https://api/cb', result, SECRET, {
      fetchImpl: impl,
      sleep,
      baseDelayMs: 100,
    });
    expect(calls).toHaveLength(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([100, 200]);
  });

  it('does not retry a non-retryable 4xx and fails', async () => {
    const { impl, calls } = fakeFetch([401, 202]);
    await expect(
      postResult('https://api/cb', result, SECRET, { fetchImpl: impl, sleep: noSleep }),
    ).rejects.toThrow(CallbackError);
    expect(calls).toHaveLength(1);
  });

  it('gives up after the configured attempts', async () => {
    const { impl, calls } = fakeFetch([500, 500, 500]);
    await expect(
      postResult('https://api/cb', result, SECRET, {
        fetchImpl: impl,
        sleep: noSleep,
        attempts: 3,
      }),
    ).rejects.toThrow(CallbackError);
    expect(calls).toHaveLength(3);
  });

  it('refuses to send a result that breaks the contract', async () => {
    const { impl } = fakeFetch([202]);
    const bad = { ...result, logTail: 'x'.repeat(9000) };
    await expect(postResult('https://api/cb', bad, SECRET, { fetchImpl: impl })).rejects.toThrow();
  });
});
