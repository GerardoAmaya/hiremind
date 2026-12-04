import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SegmentedMeter } from './segmented-meter';

describe('SegmentedMeter', () => {
  it('exposes an accessible meter and clamps its value', () => {
    render(<SegmentedMeter value={1.7} label="Latency" segments={10} />);
    const meter = screen.getByRole('meter', { name: 'Latency' });
    expect(meter.getAttribute('aria-valuenow')).toBe('100');
    expect(meter.children).toHaveLength(10);
  });

  it('staggers only the filled segments when animated', () => {
    render(<SegmentedMeter value={0.5} label="Load" segments={4} animate />);
    const segments = [...screen.getByRole('meter', { name: 'Load' }).children];
    expect(segments.map((s) => s.classList.contains('hm-segment-in'))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});
