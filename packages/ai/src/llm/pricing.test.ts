import { describe, expect, it } from 'vitest';
import { estimateCostUsd, priceFor } from './pricing.js';

describe('estimateCostUsd', () => {
  it('is zero for gemini (free tier) and fake', () => {
    const usage = { inputTokens: 5_000_000, outputTokens: 1_000_000 };
    expect(estimateCostUsd('gemini', 'gemini-3.8-flash', usage)).toBe(0);
    expect(estimateCostUsd('fake', 'x', usage)).toBe(0);
  });

  it('uses the per-model price table for Claude', () => {
    expect(
      estimateCostUsd('anthropic', 'claude-opus-5-5', { inputTokens: 2_000, outputTokens: 500 }),
    ).toBe(0.018);
    expect(
      estimateCostUsd('anthropic', 'claude-haiku-5-5', {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }),
    ).toBe(0.6);
  });

  it('prices unknown Claude models at the most expensive rate', () => {
    expect(priceFor('anthropic', 'claude-unknown')).toEqual({
      inputPerMTok: 10,
      outputPerMTok: 50,
    });
  });
});
