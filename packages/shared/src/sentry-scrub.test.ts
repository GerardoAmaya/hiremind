import { describe, expect, it } from 'vitest';
import { scrubBreadcrumb, scrubEvent, scrubText } from './sentry-scrub.js';

const JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

describe('scrubText', () => {
  it('removes emails, JWTs, bearer tokens and known API keys', () => {
    const text = [
      'user ana.perez+x@empresa.com failed',
      `jwt ${JWT}`,
      'Authorization: Bearer abcdefghijklmnop123',
      'key sk-ant-api03-AAAAAAAAAAAAAAAAAAAA',
      'google AIzaSyA1234567890abcdefghijklmn',
      'github ghs_abcdefghijklmnopqrstuvwxyz0123',
      'groq gsk_abcdefghijklmnopqrstuvwxyz',
    ].join('\n');
    const out = scrubText(text);
    expect(out).not.toMatch(
      /ana\.perez|eyJhbGci|abcdefghijklmnop123|sk-ant-api03|AIzaSy|ghs_|gsk_/,
    );
    expect(out).toContain('[email]');
    expect(out).toContain('[jwt]');
    expect(out).toContain('Bearer [redacted]');
  });

  it('redacts token-like query params and magic link paths, keeping the rest', () => {
    const out = scrubText(
      'GET https://app.test/v1/github/setup?installation_id=99&state=abc123&page=2 and /i/AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    );
    expect(out).toContain('installation_id=[redacted]');
    expect(out).toContain('state=[redacted]');
    expect(out).toContain('page=2');
    expect(out).toContain('/i/[token]');
    expect(out).not.toContain('AbCdEfGhIjKl');
  });

  it('removes credentials from connection strings and private keys', () => {
    const out = scrubText(
      'connect postgresql://hiremind_app:s3cr3t@db.neon.tech/app -----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----',
    );
    expect(out).not.toContain('s3cr3t');
    expect(out).not.toContain('MIIE');
    expect(out).toContain('postgresql://[redacted]@db.neon.tech/app');
  });
});

describe('scrubEvent', () => {
  const event = {
    message: 'Login failed for ana@empresa.com',
    request: {
      method: 'POST',
      url: 'https://api.test/v1/candidate/sessions?token=supersecrettoken123',
      query_string: 'token=supersecrettoken123&lang=es',
      headers: {
        Cookie: 'hm_at=xyz; hm_rt=abc',
        Authorization: `Bearer ${JWT}`,
        'x-hm-edge': 'edge-secret',
        'x-hub-signature-256': 'sha256=deadbeef',
        'User-Agent': 'Mozilla/5.0',
        'content-type': 'application/json',
      },
      cookies: { hm_at: 'xyz' },
      data: '{"password":"hunter2","cv":"..."}',
      env: { REMOTE_ADDR: '1.2.3.4' },
    },
    user: { id: '0190-user', email: 'ana@empresa.com', ip_address: '1.2.3.4', username: 'ana' },
    extra: {
      password: 'hunter2',
      nested: { apiKey: 'k', refreshToken: 'r', note: 'mail me at bob@x.io', count: 3 },
    },
    exception: { values: [{ type: 'Error', value: `bad token ${JWT}` }] },
    breadcrumbs: [{ category: 'http', data: { url: '/v1/auth/refresh?code=abc' } }],
    tags: { environment: 'production', release: 'api@1.2.3' },
  };

  it('drops cookies, auth headers, bodies and env; keeps safe headers', () => {
    const out = scrubEvent(event);
    expect(out.request).toEqual({
      method: 'POST',
      url: 'https://api.test/v1/candidate/sessions?token=[redacted]',
      query_string: 'token=[redacted]&lang=es',
      headers: { 'User-Agent': 'Mozilla/5.0', 'content-type': 'application/json' },
    });
  });

  it('keeps only the user id and scrubs every nested string and sensitive key', () => {
    const out = scrubEvent(event);
    expect(out.user).toEqual({ id: '0190-user' });
    expect(out.extra).toEqual({
      password: '[redacted]',
      nested: {
        apiKey: '[redacted]',
        refreshToken: '[redacted]',
        note: 'mail me at [email]',
        count: 3,
      },
    });
    const serialized = JSON.stringify(out);
    for (const leak of [
      'ana@empresa.com',
      'hunter2',
      'eyJhbGci',
      'hm_at=xyz',
      'edge-secret',
      '1.2.3.4',
      'code=abc',
    ]) {
      expect(serialized).not.toContain(leak);
    }
    expect(out.tags).toEqual(event.tags);
  });

  it('does not mutate the original event', () => {
    const copy = structuredClone(event);
    scrubEvent(event);
    expect(event).toEqual(copy);
  });

  it('scrubs breadcrumbs on their own too', () => {
    expect(
      scrubBreadcrumb({
        message: `token ${JWT}`,
        data: { authorization: 'x', url: '/x?ticket=t' },
      }),
    ).toEqual({
      message: 'token [jwt]',
      data: { authorization: '[redacted]', url: '/x?ticket=[redacted]' },
    });
  });
});
