import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CellBar } from './cell-bar';
import { DiffHunkHeader, DiffLineRow } from './diff-view';
import { LevelScale } from './level-scale';
import { QuoteChip } from './quote-chip';
import { SeverityChip } from './severity-chip';
import { TabStrip } from './tab-strip';
import { usePrefersReducedMotion } from './use-reduced-motion';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Tabs() {
  const [value, setValue] = useState<'a' | 'b' | 'c'>('a');
  return (
    <TabStrip
      idPrefix="t"
      label="Detail"
      value={value}
      onChange={setValue}
      items={[
        { value: 'a', label: 'Alpha' },
        { value: 'b', label: 'Beta', count: 3 },
        { value: 'c', label: 'Gamma' },
      ]}
    />
  );
}

describe('TabStrip', () => {
  it('follows the WAI-ARIA tabs pattern with roving focus', () => {
    render(<Tabs />);
    const alpha = screen.getByRole('tab', { name: 'Alpha' });
    expect(alpha.getAttribute('aria-selected')).toBe('true');
    expect(alpha.getAttribute('aria-controls')).toBe('t-panel-a');
    expect(screen.getByRole('tab', { name: /Beta/ }).tabIndex).toBe(-1);
    fireEvent.keyDown(alpha, { key: 'ArrowLeft' });
    const gamma = screen.getByRole('tab', { name: 'Gamma' });
    expect(gamma.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(gamma);
    fireEvent.keyDown(gamma, { key: 'Home' });
    expect(document.activeElement).toBe(alpha);
  });
});

describe('evidence primitives', () => {
  it('reads levels as text, including no evidence', () => {
    const { rerender } = render(<LevelScale level={3} label="Clarity: 3 of 4" emptyText="n/a" />);
    expect(screen.getByRole('img', { name: 'Clarity: 3 of 4' })).toBeTruthy();
    expect(screen.getByText('3/4')).toBeTruthy();
    rerender(<LevelScale level={null} label="Clarity: none" emptyText="No evidence" />);
    expect(screen.getByText('No evidence')).toBeTruthy();
  });

  it('renders quotes as text and as a button when it leads somewhere', () => {
    const onSelect = vi.fn();
    const { container } = render(
      <QuoteChip quote="<b>bold</b>" source="a.ts:3" onSelect={onSelect} actionLabel="Go" />,
    );
    fireEvent.click(screen.getByRole('button', { name: /a\.ts:3/ }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('“<b>bold</b>”')).toBeTruthy();
  });

  it('fills cells without inline styles', () => {
    const { container } = render(<CellBar filled={3} cells={5} label="3 of 5" />);
    const cells = container.querySelectorAll('[role="img"] > span');
    expect(cells).toHaveLength(5);
    expect([...cells].filter((c) => c.className.includes('bg-amber'))).toHaveLength(3);
    expect(container.querySelector('[style]')).toBeNull();
  });

  it('marks diff lines by kind with text and accepts an info severity', () => {
    render(
      <>
        <DiffHunkHeader header="@@ -1 +1 @@" />
        <DiffLineRow
          kind="add"
          oldLine={null}
          newLine={4}
          text="<i>x</i>"
          id="l4"
          kindLabel="added"
          highlighted
        />
        <SeverityChip level={0} label="Info" />
      </>,
    );
    const row = document.getElementById('l4');
    expect(row?.getAttribute('data-highlighted')).toBe('true');
    expect(row?.tabIndex).toBe(-1);
    expect(screen.getByText('added')).toBeTruthy();
    expect(screen.getByText('<i>x</i>')).toBeTruthy();
    expect(screen.getByText('Info')).toBeTruthy();
  });
});

describe('usePrefersReducedMotion', () => {
  function Probe() {
    return <span>{usePrefersReducedMotion() ? 'reduce' : 'full'}</span>;
  }

  it('follows the media query', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    render(<Probe />);
    expect(screen.getByText('reduce')).toBeTruthy();
  });

  it('defaults to full motion without matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);
    render(<Probe />);
    expect(screen.getByText('full')).toBeTruthy();
  });
});
