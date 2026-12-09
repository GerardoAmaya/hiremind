import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { CountUp, countUpDigitClasses } from './count-up';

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

  describe('css mode', () => {
    it('server-renders the real value as text, never a 0 placeholder, and no style attribute', () => {
      const html = renderToString(<CountUp value={42} mode="css" className="min-w-[2ch]" />);
      expect(html).toContain('>42</span>');
      expect(html).not.toMatch(/>0</);
      expect(html).not.toContain('style=');
      expect(html).toContain('hm-count-t4 hm-count-o2');
    });

    it('hides the animated counter from screen readers and keeps the real value readable', () => {
      const { container } = render(<CountUp value={7} suffix="%" mode="css" />);
      const run = container.querySelector('.hm-count-run');
      expect(run?.getAttribute('aria-hidden')).toBe('true');
      expect(run?.className).toContain('hm-count-o7');
      expect(container.querySelector('.hm-count-final')?.textContent).toBe('7%');
      expect(container.querySelector('.tabular-nums')).toBeTruthy();
    });

    it('renders values it cannot animate statically', () => {
      const { container } = render(<CountUp value={1200} mode="css" />);
      expect(container.querySelector('.hm-count-run')).toBeNull();
      expect(container.textContent).toBe('1200');
    });

    it('maps each digit to its class and skips zeros', () => {
      expect(countUpDigitClasses(0)).toBe('');
      expect(countUpDigitClasses(305)).toBe('hm-count-h3 hm-count-o5');
      expect(countUpDigitClasses(999)).toBe('hm-count-h9 hm-count-t9 hm-count-o9');
      expect(countUpDigitClasses(-1)).toBeNull();
      expect(countUpDigitClasses(1.5)).toBeNull();
      expect(countUpDigitClasses(1000)).toBeNull();
    });
  });
});
