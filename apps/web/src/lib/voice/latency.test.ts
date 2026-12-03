import { describe, expect, it } from 'vitest';
import { percentile, summarize, TurnLatencyTracker } from './latency';

describe('percentile / summarize', () => {
  it('handles empty input', () => {
    expect(summarize([])).toEqual({ count: 0, last: null, p50: null, p95: null });
  });

  it('computes nearest-rank percentiles', () => {
    const values = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);
    expect(percentile(values, 50)).toBe(1000);
    expect(percentile(values, 95)).toBe(1900);
    expect(summarize([300, 100, 200])).toMatchObject({ count: 3, last: 200, p50: 200 });
  });
});

describe('TurnLatencyTracker', () => {
  it('measures from the last voiced frame to the first model audio', () => {
    const t = new TurnLatencyTracker(0.02);
    t.onMicFrame(0.1, 1000, false);
    t.onMicFrame(0.1, 1500, false);
    t.onMicFrame(0.001, 1600, false); // silencio: no mueve el fin del habla
    expect(t.onModelAudio(2300)).toBe(800);
    expect(t.onModelAudio(2400)).toBeNull(); // mismo turno
    t.onModelTurnEnd();
    expect(t.summary()).toMatchObject({ count: 1, p50: 800 });
  });

  it('ignores mic energy while the avatar is playing (echo)', () => {
    const t = new TurnLatencyTracker(0.02);
    t.onMicFrame(0.5, 1000, true);
    expect(t.onModelAudio(1200)).toBeNull();
  });

  it('does not count a model turn the candidate did not trigger', () => {
    const t = new TurnLatencyTracker(0.02);
    t.onMicFrame(0.1, 1000, false);
    t.onModelAudio(1500);
    t.onModelTurnEnd();
    expect(t.onModelAudio(4000)).toBeNull();
    expect(t.summary().count).toBe(1);
  });
});
