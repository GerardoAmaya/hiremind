import { describe, expect, it } from 'vitest';
import { buildCsp, mediaOrigins, R2_MEDIA_ORIGIN, showsCandidatePhoto } from './csp';

describe('buildCsp', () => {
  it('is strict in production', () => {
    const csp = buildCsp({ nonce: 'abc', isDev: false, connectSrc: ['wss://voice.hiremind.dev'] });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("connect-src 'self' blob: wss://voice.hiremind.dev");
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('allows eval only in development (React debugging)', () => {
    const csp = buildCsp({ nonce: 'abc', isDev: true, connectSrc: [] });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('allows signed recording URLs in media-src', () => {
    const csp = buildCsp({
      nonce: 'abc',
      isDev: false,
      connectSrc: [],
      mediaSrc: mediaOrigins(undefined),
    });
    expect(csp).toContain(`media-src 'self' blob: ${R2_MEDIA_ORIGIN}`);
  });

  it('allows only the signed storage origin for images (candidate photo)', () => {
    const csp = buildCsp({ nonce: 'abc', isDev: false, connectSrc: [] });
    expect(csp).toContain("img-src 'self' blob: data:;");
    const withPhoto = buildCsp({
      nonce: 'abc',
      isDev: false,
      connectSrc: [],
      imgSrc: mediaOrigins(undefined),
    });
    expect(withPhoto).toContain(`img-src 'self' blob: data: ${R2_MEDIA_ORIGIN};`);
    expect(withPhoto).not.toMatch(/img-src[^;]*(\*;| \* |https:;)/);
  });
});

describe('showsCandidatePhoto', () => {
  it('is only for the candidate account and careers pages, never the embed or the rest', () => {
    expect(showsCandidatePhoto('/candidate/profile', false)).toBe(true);
    expect(showsCandidatePhoto('/careers/acme/123', false)).toBe(true);
    expect(showsCandidatePhoto('/careers', false)).toBe(true);
    expect(showsCandidatePhoto('/careers/acme/embed', true)).toBe(false);
    for (const path of ['/', '/app/settings', '/admin', '/i/abc', '/careersx', '/candidates']) {
      expect(showsCandidatePhoto(path, false)).toBe(false);
    }
  });
});

describe('mediaOrigins', () => {
  it('always includes R2 and keeps only valid http(s) origins', () => {
    expect(
      mediaOrigins('http://localhost:9100/bucket, javascript:alert(1), nope,https://cdn.test'),
    ).toEqual([R2_MEDIA_ORIGIN, 'http://localhost:9100', 'https://cdn.test']);
  });
});
