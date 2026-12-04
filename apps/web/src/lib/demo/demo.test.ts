import { describe, expect, it } from 'vitest';
import { siteUrl } from '../site';
import { demoStartProblem, formatRemaining, isSafeCandidatePath, secondsUntil } from './demo';

describe('demo helpers', () => {
  it('counts down to expiresAt without going negative', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    expect(secondsUntil('2026-12-04T11:42:05Z', now)).toBe(6125);
    expect(secondsUntil('2026-12-04T09:00:00Z', now)).toBe(0);
    expect(secondsUntil('nope', now)).toBe(0);
  });

  it('formats hours only when needed', () => {
    expect(formatRemaining(6125)).toBe('1:42:05');
    expect(formatRemaining(125)).toBe('02:05');
    expect(formatRemaining(-3)).toBe('00:00');
  });

  it('maps start errors to visitor-facing problems', () => {
    expect(demoStartProblem('demo_quota_exceeded')).toBe('quota');
    expect(demoStartProblem('rate_limited')).toBe('rateLimited');
    expect(demoStartProblem('demo_capacity_reached')).toBe('capacity');
    expect(demoStartProblem('not_found')).toBe('disabled');
    expect(demoStartProblem('captcha_failed')).toBe('captcha');
    expect(demoStartProblem('network')).toBe('retry');
  });

  it('only follows same-origin candidate paths', () => {
    expect(isSafeCandidatePath(`/i/${'a'.repeat(43)}`)).toBe(true);
    expect(isSafeCandidatePath('//evil.test/i/x')).toBe(false);
    expect(isSafeCandidatePath('https://evil.test')).toBe(false);
  });

  it('resolves the public site origin', () => {
    expect(siteUrl({ SITE_URL: 'https://hiremind.example/path' }).toString()).toBe(
      'https://hiremind.example/',
    );
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'hm.vercel.app' }).toString()).toBe(
      'https://hm.vercel.app/',
    );
    expect(siteUrl({ SITE_URL: 'javascript:alert(1)' }).toString()).toBe('http://localhost:3000/');
  });
});
