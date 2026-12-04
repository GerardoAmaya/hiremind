import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvidenceChip } from './evidence-chip';
import { SortHeader } from './sort-header';
import { scoreCell, VerdictScale } from './verdict-scale';

afterEach(() => {
  cleanup();
});

const BANDS = [
  { key: 'STRONG_HIRE', label: 'Strong hire', min: 75, max: 100, tone: 'pass' as const },
  { key: 'HIRE', label: 'Hire', min: 60, max: 100, tone: 'candidate' as const },
  { key: 'NO_HIRE', label: 'No hire', min: 0, max: 70, tone: 'amber' as const },
  { key: 'STRONG_NO_HIRE', label: 'Strong no hire', min: 0, max: 45, tone: 'fail' as const },
];

describe('VerdictScale', () => {
  it('is one labelled image with a track per band and marks the active band in text', () => {
    render(<VerdictScale bands={BANDS} score={72} active="HIRE" label="Score 72 in Hire" />);
    const img = screen.getByRole('img', { name: 'Score 72 in Hire' });
    expect(img.querySelectorAll('[data-active]')).toHaveLength(1);
    expect(img.textContent).toContain('▸ Hire');
  });

  it('maps a score to its cell, clamped to the scale', () => {
    expect(scoreCell(0)).toBe(0);
    expect(scoreCell(72)).toBe(36);
    expect(scoreCell(100)).toBe(49);
  });
});

describe('SortHeader', () => {
  it('exposes aria-sort and sorts with a real button', () => {
    const onSort = vi.fn();
    render(
      <table>
        <thead>
          <tr>
            <SortHeader direction="descending" onSort={onSort} actionLabel="Sort by score">
              Score
            </SortHeader>
            <SortHeader direction={null} onSort={onSort} actionLabel="Sort by name">
              Name
            </SortHeader>
          </tr>
        </thead>
      </table>,
    );
    const headers = screen.getAllByRole('columnheader');
    expect(headers[0]?.getAttribute('aria-sort')).toBe('descending');
    expect(headers[1]?.getAttribute('aria-sort')).toBe('none');
    fireEvent.click(screen.getByRole('button', { name: /Sort by name/ }));
    expect(onSort).toHaveBeenCalledTimes(1);
  });
});

describe('EvidenceChip', () => {
  it('renders hostile text inert and becomes a button with onSelect', () => {
    const onSelect = vi.fn();
    const hostile = '<img src=x onerror=alert(1)>';
    render(
      <EvidenceChip kind="VOICE" quoted source="03:12" onSelect={onSelect} actionLabel="Go">
        {hostile}
      </EvidenceChip>,
    );
    expect(document.querySelector('img')).toBeNull();
    const button = screen.getByRole('button');
    expect(button.textContent).toContain(hostile);
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalled();
  });

  it('becomes a link with href, with its action label for screen readers', () => {
    render(
      <EvidenceChip kind="TEST" href="/app/interviews/1?ev=s.0.0#report" actionLabel="Open">
        Criterion
      </EvidenceChip>,
    );
    const link = screen.getByRole('link', { name: /Criterion.*Open/ });
    expect(link.getAttribute('href')).toBe('/app/interviews/1?ev=s.0.0#report');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
