import { errorResponseSchema } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, HttpClient, TEST_ORIGIN, type TestApp } from './test/test-app.js';

describe('api (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it('serves /health', async () => {
    const res = await fetch(`${t.baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('returns 404 as {error, message} without leaking a stack trace', async () => {
    const res = await fetch(`${t.baseUrl}/does-not-exist`);
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(errorResponseSchema.parse(JSON.parse(body)).error).toBe('not_found');
    expect(body).not.toMatch(/at .*\.(ts|js):\d+/);
  });

  it('rejects malformed JSON with a clean 400', async () => {
    const res = await new HttpClient(t.baseUrl).request(
      'POST',
      '/v1/auth/login',
      undefined,
      '{bad',
    );
    const body = await res.text();
    expect(res.status).toBe(400);
    expect(errorResponseSchema.parse(JSON.parse(body)).error).toBe('bad_request');
    expect(body).not.toMatch(/at .*\.(ts|js):\d+/);
  });

  it('sends security headers and no-store', async () => {
    const res = await fetch(`${t.baseUrl}/health`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-powered-by')).toBeNull();
    // F8: CSP que no deja cargar nada ni embeber la API, y HSTS.
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
  });

  it('rejects JSON bodies over the general 32 KB limit with 413 (no stack trace)', async () => {
    const res = await fetch(`${t.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { origin: TEST_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@example.com', password: 'x'.repeat(40_000) }),
    });
    expect(res.status).toBe(413);
    const text = await res.text();
    expect(text).not.toMatch(/at .+\.(js|ts):\d+/);
  });

  it('rejects state-changing requests without an allowed Origin', async () => {
    const body = { email: 'a@example.test', password: 'whatever-password' };
    const noOrigin = await new HttpClient(t.baseUrl, null).post('/v1/auth/login', body);
    expect(noOrigin.status).toBe(403);
    const evil = await new HttpClient(t.baseUrl, 'https://evil.example').post(
      '/v1/auth/login',
      body,
    );
    expect(evil.status).toBe(403);
    expect(errorResponseSchema.parse(await evil.json()).error).toBe('forbidden');
  });
});
