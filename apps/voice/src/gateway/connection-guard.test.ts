import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { clientIp, ConnectionRateLimiter, isAllowedOrigin } from './connection-guard.js';

describe('isAllowedOrigin', () => {
  const allowed = ['http://localhost:3000'];
  it('allows exact matches only', () => {
    expect(isAllowedOrigin('http://localhost:3000', allowed)).toBe(true);
    expect(isAllowedOrigin('http://localhost:3000.evil.com', allowed)).toBe(false);
    expect(isAllowedOrigin(undefined, allowed)).toBe(false);
  });
});

describe('clientIp', () => {
  const req = (xff?: string) =>
    ({
      headers: xff ? { 'x-forwarded-for': xff } : {},
      socket: { remoteAddress: '10.0.0.1' },
    }) as unknown as IncomingMessage;

  it('ignores X-Forwarded-For unless the proxy is trusted', () => {
    expect(clientIp(req('1.1.1.1'), false)).toBe('10.0.0.1');
  });
  it('uses the last hop appended by the trusted proxy, not the spoofable first one', () => {
    expect(clientIp(req('6.6.6.6, 2.2.2.2'), true)).toBe('2.2.2.2');
  });
});

describe('ConnectionRateLimiter', () => {
  it('caps concurrent connections per IP', () => {
    const limiter = new ConnectionRateLimiter(2, 100);
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('a')).toBe(false);
    expect(limiter.tryAcquire('b')).toBe(true);
    limiter.release('a');
    expect(limiter.tryAcquire('a')).toBe(true);
  });

  it('caps new connections per minute and recovers after the window', () => {
    let now = 0;
    const limiter = new ConnectionRateLimiter(100, 2, () => now);
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('a')).toBe(false);
    now = 61_000;
    expect(limiter.tryAcquire('a')).toBe(true);
  });
});
