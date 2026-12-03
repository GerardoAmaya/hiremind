import { createHmac } from 'node:crypto';
import type { VoiceCompleteRequest } from '@hiremind/shared';
import { describe, expect, it, vi } from 'vitest';
import { redeemResponse, VALID_TICKET } from '../gateway/fakes.test-utils.js';
import {
  HttpInternalApiClient,
  InternalApiError,
  InternalApiUnauthorizedError,
} from './internal-api.client.js';
import { signInternalRequest } from './signature.js';

const SECRET = 's'.repeat(40);
const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const NOW_MS = 1_800_000_000_123;

const report: VoiceCompleteRequest = {
  endReason: 'completed',
  durationMs: 1000,
  provider: 'gemini-live',
  model: 'm',
  latency: { p50Ms: null, p95Ms: null, samples: 0 },
  segments: [{ speaker: 'candidate', text: 'hola', startMs: 0, endMs: 10 }],
  recording: null,
};

interface Call {
  url: string;
  init: RequestInit;
}

function client(responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next);
  });
  const sleeps: number[] = [];
  const api = new HttpInternalApiClient({
    baseUrl: 'http://api.internal',
    secret: SECRET,
    fetch: fetchMock as unknown as typeof fetch,
    now: () => NOW_MS,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });
  return { api, calls, sleeps };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('signInternalRequest', () => {
  it('produces t=<unix>,v1=<hex HMAC-SHA256(secret, `${t}.${body}`)>', () => {
    const body = '{"ticket":"abc"}';
    const t = Math.floor(NOW_MS / 1000);
    const expected = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    expect(signInternalRequest(SECRET, body, NOW_MS / 1000)).toBe(`t=${t},v1=${expected}`);
  });
});

describe('HttpInternalApiClient.redeem', () => {
  it('posts the signed body to the fixed internal route and validates the response', async () => {
    const { api, calls } = client([json(redeemResponse())]);
    const result = await api.redeem(VALID_TICKET);
    expect(result.voiceSessionId).toBe(SESSION_ID);

    const [call] = calls;
    expect(call?.url).toBe('http://api.internal/internal/v1/voice/redeem');
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('error');
    const body = call?.init.body as string;
    expect(JSON.parse(body)).toEqual({ ticket: VALID_TICKET });
    const headers = call?.init.headers as Record<string, string>;
    expect(headers['x-hm-signature']).toBe(signInternalRequest(SECRET, body, NOW_MS / 1000));
  });

  it('maps 401 to InternalApiUnauthorizedError', async () => {
    const { api } = client([json({ code: 'unauthorized' }, 401)]);
    await expect(api.redeem(VALID_TICKET)).rejects.toBeInstanceOf(InternalApiUnauthorizedError);
  });

  it('rejects responses that do not match the contract', async () => {
    const { api } = client([json({ ...redeemResponse(), voiceSessionId: 'nope' })]);
    await expect(api.redeem(VALID_TICKET)).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('maps network failures and 5xx without details', async () => {
    const { api } = client([new TypeError('fetch failed http://secret'), json({}, 503)]);
    await expect(api.redeem(VALID_TICKET)).rejects.toMatchObject({ kind: 'network' });
    await expect(api.redeem(VALID_TICKET)).rejects.toMatchObject({ kind: 'status', status: 503 });
  });

  it('validates the ticket before sending', async () => {
    const { api, calls } = client([]);
    await expect(api.redeem('short')).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('HttpInternalApiClient.complete', () => {
  it('posts to the session route', async () => {
    const { api, calls } = client([new Response(null, { status: 202 })]);
    await api.complete(SESSION_ID, report);
    expect(calls[0]?.url).toBe(
      `http://api.internal/internal/v1/voice/sessions/${SESSION_ID}/complete`,
    );
  });

  it('retries 3 times with backoff on network errors and 5xx, re-signing each attempt', async () => {
    const { api, calls, sleeps } = client([
      new TypeError('down'),
      json({}, 502),
      json({}, 500),
      new Response(null, { status: 202 }),
    ]);
    await api.complete(SESSION_ID, report);
    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([500, 1_500, 4_000]);
  });

  it('gives up after 3 retries', async () => {
    const { api, calls } = client([json({}, 500), json({}, 500), json({}, 500), json({}, 500)]);
    await expect(api.complete(SESSION_ID, report)).rejects.toBeInstanceOf(InternalApiError);
    expect(calls).toHaveLength(4);
  });

  it('does not retry 4xx', async () => {
    const { api, calls } = client([json({}, 400)]);
    await expect(api.complete(SESSION_ID, report)).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);
  });

  it('refuses invalid reports and ids before sending', async () => {
    const { api, calls } = client([]);
    await expect(
      api.complete(SESSION_ID, {
        ...report,
        segments: [{ speaker: 'candidate', text: ' ', startMs: 0, endMs: 1 }],
      }),
    ).rejects.toThrow();
    await expect(api.complete('../../admin', report)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
