import { describe, expect, it } from 'vitest';
import { formatLocalClock } from './local-clock';

describe('formatLocalClock', () => {
  it('uses a 12-hour clock with seconds and the zone offset', () => {
    const value = formatLocalClock(new Date(2026, 11, 4, 13, 24, 2), 'es');
    expect(value).toMatch(/^1:24:02\s?p\.?\s?m\.? · (GMT|UTC)/);
  });

  it('follows the English locale', () => {
    expect(formatLocalClock(new Date(2026, 11, 4, 9, 5, 7), 'en')).toMatch(/^9:05:07\sAM · /);
  });
});
