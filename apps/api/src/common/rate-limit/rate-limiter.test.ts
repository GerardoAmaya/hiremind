import { describe, expect, it } from 'vitest';
import { InMemoryRateLimiter } from './rate-limiter.js';

describe('InMemoryRateLimiter', () => {
  const rule = { limit: 2, windowSeconds: 10 };

  it('allows up to the limit and then blocks until the window resets', async () => {
    let now = 0;
    const limiter = new InMemoryRateLimiter(() => now);
    expect((await limiter.hit('k', rule)).allowed).toBe(true);
    expect((await limiter.hit('k', rule)).allowed).toBe(true);
    const blocked = await limiter.hit('k', rule);
    expect(blocked).toEqual({ allowed: false, retryAfterSeconds: 10 });
    now = 10_000;
    expect((await limiter.hit('k', rule)).allowed).toBe(true);
  });

  it('check does not count and reset forgets', async () => {
    const limiter = new InMemoryRateLimiter(() => 0);
    expect((await limiter.check('k', rule)).allowed).toBe(true);
    await limiter.hit('k', rule);
    await limiter.hit('k', rule);
    expect((await limiter.check('k', rule)).allowed).toBe(false);
    await limiter.reset('k');
    expect((await limiter.check('k', rule)).allowed).toBe(true);
  });

  it('keeps keys independent and bounded', async () => {
    const limiter = new InMemoryRateLimiter(() => 0, 2);
    await limiter.hit('a', rule);
    await limiter.hit('b', rule);
    await limiter.hit('c', rule);
    // 'a' fue descartada al superar el tope: vuelve a empezar desde cero.
    expect((await limiter.check('a', rule)).allowed).toBe(true);
    expect((await limiter.hit('c', rule)).allowed).toBe(true);
  });
});
