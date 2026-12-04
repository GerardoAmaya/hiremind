// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderWithIntl } from '@/test/render';
import { comparison, JOB, ORG } from '@/test/report-fixtures';
import { JobComparisonPanel } from './job-comparison';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PATH = `/orgs/${ORG}/jobs/${JOB}/comparison`;

function names(): string[] {
  const table = screen.getByRole('table');
  return within(table)
    .getAllByRole('rowheader')
    .map((cell) => within(cell).getByRole('link').textContent ?? '');
}

/** Lo que hace el teclado en un botón nativo: foco y activación (Enter/Espacio = click). */
function activateWithKeyboard(button: HTMLElement) {
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
}

describe('JobComparisonPanel', () => {
  it('sorts by final score by default, with unscored candidates last', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: comparison() }]);
    renderWithIntl(<JobComparisonPanel orgId={ORG} jobId={JOB} />);
    await screen.findByRole('table');
    expect(names()).toEqual(['Grace', 'Ada', 'Linus', 'Barbara']);
    const score = screen.getByRole('columnheader', { name: /Final/ });
    expect(score.getAttribute('aria-sort')).toBe('descending');
    expect(screen.getByText('4 candidates')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ada' }).getAttribute('href')).toBe(
      `/app/interviews/${comparison().items[1]?.interviewId ?? ''}`,
    );
  });

  it('re-sorts from the keyboard with real header buttons and announces the order', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: comparison() }]);
    renderWithIntl(<JobComparisonPanel orgId={ORG} jobId={JOB} />);
    await screen.findByRole('table');

    const review = screen.getByRole('button', { name: /Sort by Review/ });
    expect(review.tagName).toBe('BUTTON');
    activateWithKeyboard(review);
    expect(names()).toEqual(['Ada', 'Grace', 'Linus', 'Barbara']);
    expect(screen.getByRole('columnheader', { name: /Review/ }).getAttribute('aria-sort')).toBe(
      'descending',
    );
    expect(screen.getByRole('columnheader', { name: /Final/ }).getAttribute('aria-sort')).toBe(
      'none',
    );

    // Segunda activación: ascendente, y sin puntaje sigue al final.
    activateWithKeyboard(review);
    expect(names()).toEqual(['Linus', 'Grace', 'Ada', 'Barbara']);

    activateWithKeyboard(screen.getByRole('button', { name: /Sort by Candidate/ }));
    expect(names()).toEqual(['Ada', 'Barbara', 'Grace', 'Linus']);
    expect(document.querySelector('caption')?.textContent).toBe(
      'Candidates for this job, sorted by Candidate, ascending.',
    );
  });

  it('shows an empty state when nobody was interviewed', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: { ...comparison(), items: [] } }]);
    renderWithIntl(<JobComparisonPanel orgId={ORG} jobId={JOB} />);
    expect(await screen.findByText(/No candidates have been interviewed/)).toBeTruthy();
  });
});
