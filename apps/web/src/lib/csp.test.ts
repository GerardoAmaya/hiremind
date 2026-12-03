import { describe, expect, it } from 'vitest';
import { buildCsp } from './csp';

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
});
