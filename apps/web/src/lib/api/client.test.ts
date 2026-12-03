import { sessionResponseSchema, type SessionResponse } from '@hiremind/shared';
import { describe, expect, it, vi } from 'vitest';
import { createAuthApi } from './auth';
import { createApiClient } from './client';
import { ApiError } from './errors';

const session: SessionResponse = {
  user: {
    id: '0b6f3a52-6c0e-4c55-9a0e-6f0f0a2b5d11',
    email: 'ada@acme.dev',
    name: 'Ada',
    locale: 'es',
  },
  organization: { id: '5e1d7a3c-9b8f-4f5e-8d2c-1a2b3c4d5e6f', name: 'Acme', slug: 'acme' },
  role: 'OWNER',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function mockFetch(...handlers: Handler[]) {
  const queue = [...handlers];
  return vi.fn((url: string, init: RequestInit) => {
    const next = queue.shift();
    if (!next) throw new Error(`unexpected fetch ${url}`);
    return Promise.resolve(next(url, init));
  });
}

describe('createApiClient', () => {
  it('sends same-origin JSON requests to the relative /api/v1 prefix and validates the response', async () => {
    const fetch = mockFetch(() => json(200, session));
    const client = createApiClient({ fetch });

    const result = await client.json('/auth/login', {
      body: { email: 'ada@acme.dev', password: 'x' },
      schema: sessionResponseSchema,
    });

    expect(result).toEqual(session);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('/api/v1/auth/login');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBe(JSON.stringify({ email: 'ada@acme.dev', password: 'x' }));
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
  });

  it('maps the {error, message} body to a typed ApiError', async () => {
    const fetch = mockFetch(() =>
      json(401, { error: 'invalid_credentials', message: 'Invalid email or password' }),
    );
    const api = createAuthApi(createApiClient({ fetch }));

    const error = await api.login({ email: 'a@b.co', password: 'nope' }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'invalid_credentials', status: 401 });
    // El 401 de login es definitivo: nunca intenta refrescar.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('derives the code from the status when the body is not in the contract shape', async () => {
    const fetch = mockFetch(() => new Response('<html>bad gateway</html>', { status: 429 }));
    const client = createApiClient({ fetch });

    await expect(client.send('/auth/logout', { method: 'POST' })).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
    });
  });

  it('on 401 refreshes once and retries the original request', async () => {
    const fetch = mockFetch(
      () => json(401, { error: 'unauthorized', message: 'expired' }),
      () => json(200, session),
      () => json(200, session),
    );
    const api = createAuthApi(createApiClient({ fetch }));

    await expect(api.me()).resolves.toEqual(session);

    expect(fetch.mock.calls.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      'GET /api/v1/auth/me',
      'POST /api/v1/auth/refresh',
      'GET /api/v1/auth/me',
    ]);
  });

  it('gives up after a failed refresh and surfaces the original 401', async () => {
    const fetch = mockFetch(
      () => json(401, { error: 'unauthorized', message: 'expired' }),
      () => json(401, { error: 'unauthorized', message: 'refresh reused' }),
    );
    const api = createAuthApi(createApiClient({ fetch }));

    await expect(api.me()).rejects.toMatchObject({ code: 'unauthorized', message: 'expired' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not loop when the retried request is still unauthorized', async () => {
    const fetch = mockFetch(
      () => json(401, { error: 'unauthorized', message: 'a' }),
      () => json(200, session),
      () => json(401, { error: 'unauthorized', message: 'b' }),
    );
    const api = createAuthApi(createApiClient({ fetch }));

    await expect(api.me()).rejects.toMatchObject({ code: 'unauthorized', message: 'b' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('shares a single in-flight refresh between concurrent 401s', async () => {
    let releaseRefresh: (r: Response) => void = () => undefined;
    const refreshGate = new Promise<Response>((resolve) => {
      releaseRefresh = resolve;
    });
    const fetch = vi.fn((url: string) => {
      if (url.endsWith('/auth/refresh')) return refreshGate;
      const meCalls = fetch.mock.calls.filter(([u]) => u.endsWith('/auth/me')).length;
      // Las dos primeras llamadas a /me fallan; los reintentos pasan.
      return Promise.resolve(
        meCalls <= 2 ? json(401, { error: 'unauthorized', message: 'x' }) : json(200, session),
      );
    });
    const api = createAuthApi(createApiClient({ fetch }));

    const both = Promise.all([api.me(), api.me()]);
    await vi.waitFor(() =>
      expect(fetch.mock.calls.filter(([u]) => u.endsWith('/auth/refresh'))).toHaveLength(1),
    );
    releaseRefresh(json(200, session));

    await expect(both).resolves.toEqual([session, session]);
    expect(fetch.mock.calls.filter(([u]) => u.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('rejects responses that do not match the shared schema', async () => {
    const fetch = mockFetch(() => json(200, { user: { id: 'not-a-uuid' } }));
    const api = createAuthApi(createApiClient({ fetch }));

    await expect(api.me()).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('wraps transport failures as a network ApiError', async () => {
    const fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const api = createAuthApi(createApiClient({ fetch }));

    await expect(api.logout()).rejects.toMatchObject({ code: 'network', status: 0 });
  });

  it('encodes path parameters so a token cannot change the route', async () => {
    const fetch = mockFetch(() => json(404, { error: 'not_found', message: 'nope' }));
    const api = createAuthApi(createApiClient({ fetch }));

    await api.previewInvitation('../auth/me?x=1').catch(() => undefined);

    expect(fetch.mock.calls[0]![0]).toBe('/api/v1/invitations/..%2Fauth%2Fme%3Fx%3D1');
  });
});
