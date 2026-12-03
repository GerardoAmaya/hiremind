import { errorResponseSchema } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, HttpClient, type TestApp } from './test/test-app.js';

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
