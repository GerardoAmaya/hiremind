import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountUp } from './count-up';

describe('CountUp', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('announces only the final value and lands on it', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    render(<CountUp value={42} durationMs={300} />);
    expect(screen.getByText('42', { selector: '.sr-only' })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(screen.getAllByText('42')).toHaveLength(2);
    vi.useRealTimers();
  });

  it('shows the value at once when the user prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    render(<CountUp value={7} />);
    expect(screen.getAllByText('7')).toHaveLength(2);
  });
});
