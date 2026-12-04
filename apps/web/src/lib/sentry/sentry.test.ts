import { describe, expect, it, vi } from 'vitest';
import { buildCsp } from '../csp';
import { parseSentryDsn } from './dsn';
import { createReporter, MAX_EVENTS_PER_PAGE, parseStack } from './reporter';
import { scrubText, scrubUrl } from './scrub';

const DSN = 'https://0123456789abcdef0123456789abcdef@o123.ingest.us.sentry.io/4507';
const TOKEN = 'Ab3_dE-fGh1jKlMnOpQrStUvWxYz0123456789';

describe('parseSentryDsn', () => {
  it('builds the envelope endpoint and exposes only the ingest origin', () => {
    const dsn = parseSentryDsn(DSN);
    expect(dsn?.origin).toBe('https://o123.ingest.us.sentry.io');
    expect(dsn?.envelopeUrl).toBe(
      'https://o123.ingest.us.sentry.io/api/4507/envelope/?sentry_key=0123456789abcdef0123456789abcdef&sentry_version=7',
    );
  });

  it.each([
    undefined,
    '',
    'not a url',
    'http://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/1',
    'https://o1.ingest.sentry.io/1',
    'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/abc',
    'https://0123456789abcdef0123456789abcdef:secret@o1.ingest.sentry.io/1',
    'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/1?x=1',
  ])('rejects %j', (value) => {
    expect(parseSentryDsn(value)).toBeNull();
  });
});

describe('scrubbing', () => {
  it('drops query and hash and masks token segments', () => {
    expect(scrubUrl(`https://hiremind.app/i/${TOKEN}?t=1#x`)).toBe(
      'https://hiremind.app/i/[token]',
    );
    expect(scrubUrl(`/invite/${TOKEN}`)).toBe('/invite/[token]');
    expect(scrubUrl('/app/interviews/3f2b8c1e-1d2a-4b5c-9d8e-7f6a5b4c3d2e?tab=report')).toBe(
      '/app/interviews/[id]',
    );
    expect(scrubUrl('/i/behavioral')).toBe('/i/behavioral');
  });

  it('removes emails, bearer tokens, JWTs and embedded URLs with tokens', () => {
    const text = scrubText(
      `fetch failed for ana@acme.test at https://x.test/i/${TOKEN}?code=1 with Bearer abc.def eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl`,
    );
    expect(text).not.toContain('ana@acme.test');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('code=1');
    expect(text).not.toContain('abc.def');
    expect(text).toContain('[email]');
    expect(text).toContain('Bearer [redacted]');
    expect(text).toContain('[jwt]');
  });
});

describe('reporter', () => {
  function setup() {
    const send = vi.fn();
    const dsn = parseSentryDsn(DSN);
    if (!dsn) throw new Error('dsn');
    const reporter = createReporter({
      dsn,
      environment: 'production',
      send,
      now: () => Date.UTC(2026, 11, 4),
      location: () => `https://hiremind.app/i/${TOKEN}?x=1`,
    });
    return { reporter, send, dsn };
  }

  it('sends a scrubbed envelope without user data', () => {
    const { reporter, send, dsn } = setup();
    const error = new Error('boom for ana@acme.test');
    error.stack = `Error: boom\n    at render (https://hiremind.app/_next/static/chunks/app.js:10:5)\n    at https://hiremind.app/i/${TOKEN}:1:1`;
    expect(reporter.capture(error)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, body] = send.mock.calls[0] as [string, string];
    expect(url).toBe(dsn.envelopeUrl);
    const [header, item, payload] = body
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(header?.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({ type: 'event', content_type: 'application/json' });
    expect(payload?.request).toEqual({ url: 'https://hiremind.app/i/[token]' });
    expect(payload).not.toHaveProperty('user');
    expect(body).not.toContain('ana@acme.test');
    expect(body).not.toContain(TOKEN);
    expect(payload?.environment).toBe('production');
  });

  it('deduplicates identical errors and caps events per page', () => {
    const { reporter, send } = setup();
    // El mismo error llega por el límite de React y por window.onerror: se manda una vez.
    const same = new Error('same');
    expect(reporter.capture(same)).toBe(true);
    expect(reporter.capture(same)).toBe(false);
    for (let i = 0; i < MAX_EVENTS_PER_PAGE + 5; i++) reporter.capture(new Error(`e${i}`));
    expect(send).toHaveBeenCalledTimes(MAX_EVENTS_PER_PAGE);
  });

  it('parses Chrome and Firefox stacks, most recent frame last', () => {
    const frames = parseStack(
      'Error: x\n    at outer (https://h/_next/a.js:1:2)\n    at inner (https://h/_next/b.js:3:4)',
    );
    expect(frames.map((f) => f.function)).toEqual(['inner', 'outer']);
    expect(parseStack('inner@https://h/_next/b.js:3:4')[0]?.lineno).toBe(3);
  });
});

describe('CSP for Sentry and Turnstile', () => {
  it('opens connect-src only to the configured origins and frames only when set', () => {
    const csp = buildCsp({
      nonce: 'n',
      isDev: false,
      connectSrc: ['https://o123.ingest.us.sentry.io'],
      frameSrc: ['https://challenges.cloudflare.com'],
    });
    expect(csp).toContain("connect-src 'self' blob: https://o123.ingest.us.sentry.io");
    expect(csp).toContain('frame-src https://challenges.cloudflare.com');
    expect(buildCsp({ nonce: 'n', isDev: false, connectSrc: [] })).toContain("frame-src 'none'");
  });
});
