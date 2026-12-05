// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderWithIntl } from '@/test/render';
import {
  COMPARE_PATH,
  comparisonData,
  JOB,
  ORG,
  technicalComparisonData,
} from '@/test/compare-fixtures';
import { CandidateCompare } from './candidate-compare';

const search = { value: '' };
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock('@/features/shell/session-context', () => ({
  useSession: () => ({ organization: { id: ORG } }),
}));

beforeEach(() => {
  search.value = '';
  window.history.replaceState(null, '', '/app/jobs/x/compare');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderReady(count = 5) {
  mockFetch([{ method: 'GET', path: COMPARE_PATH, status: 200, body: comparisonData(count) }]);
  renderWithIntl(<CandidateCompare jobId={JOB} />);
  return screen.findByRole('region', { name: /Comparison matrix/ });
}

function matrixColumns(region: HTMLElement): string[] {
  return within(region)
    .getAllByRole('columnheader')
    .slice(1)
    .map((th) => th.textContent.replace(/^[A-D]/, ''));
}

describe('CandidateCompare', () => {
  it('shows a skeleton while loading', () => {
    mockFetch([{ method: 'GET', path: COMPARE_PATH, status: 200, body: comparisonData() }]);
    renderWithIntl(<CandidateCompare jobId={JOB} />);
    expect(screen.getByRole('status').textContent).toBe('Loading comparison…');
  });

  it('defaults to the top three by weighted score in a focusable, scrollable region', async () => {
    const region = await renderReady();
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(matrixColumns(region)).toEqual(['Grace', 'Ada', 'Linus']);
    // Filas alineadas: veredicto, puntaje, una por parte del informe, fortalezas, riesgos, estado.
    const rows = within(region)
      .getAllByRole('rowheader')
      .map((th) => th.textContent);
    expect(rows).toEqual([
      'AI verdict',
      "Weighted scoreWith the job's weights",
      'BehavioralWeight 20 %',
      'TestsWeight 30 %',
      'ReviewWeight 25 %',
      'DefenseWeight 25 %',
      'Strengths',
      'Risks',
      'Decision',
      'Status',
    ]);
  });

  it('shows each candidate hiring decision as a text chip with its date, in matrix and ranking', async () => {
    const region = await renderReady();
    const decisionRow = within(region).getByRole('rowheader', { name: 'Decision' }).closest('tr');
    if (!decisionRow) throw new Error('row');
    const cells = within(decisionRow).getAllByRole('cell');
    expect(cells[0]?.textContent).toMatch(/Hired/);
    expect(cells[0]?.textContent).toMatch(/on /);
    expect(cells[1]?.textContent).toMatch(/Advanced/);
    expect(cells[2]?.textContent).toBe('No decision');
    const ranking = screen.getByRole('region', { name: /^Candidate ranking/ });
    expect(within(ranking).getByRole('columnheader', { name: 'Decision' })).toBeTruthy();
    expect(within(ranking).getAllByText('Hired')).toHaveLength(1);
    expect(within(ranking).getAllByText('No decision').length).toBeGreaterThan(0);
  });

  it('handles TECHNICAL_INTERVIEW jobs: behavioral + technical rows, no challenge or defense', async () => {
    mockFetch([
      { method: 'GET', path: COMPARE_PATH, status: 200, body: technicalComparisonData() },
    ]);
    renderWithIntl(<CandidateCompare jobId={JOB} />);
    const region = await screen.findByRole('region', { name: /Comparison matrix/ });
    const rows = within(region)
      .getAllByRole('rowheader')
      .map((th) => th.textContent);
    expect(rows).toContain('BehavioralWeight 40 %');
    expect(rows).toContain('Technical interviewWeight 60 %');
    expect(rows.some((r) => /^(Tests|Review|Defense)/.test(r))).toBe(false);
    const technical = within(region)
      .getByRole('rowheader', { name: /Technical interview/ })
      .closest('tr');
    if (!technical) throw new Error('row');
    expect(within(technical).getAllByRole('cell')[0]?.textContent).toContain('Best');
    // La cita de la entrevista técnica es una cita de voz que enlaza a la evidencia.
    const chip = within(region).getAllByRole('link', { name: /I would add an index/ })[0];
    expect(chip?.getAttribute('href')).toMatch(/\?ev=s\.0\.0#report$/);
  });

  it('marks the best value of each row with a star and a word, not only color', async () => {
    const region = await renderReady();
    const scoreRow = within(region)
      .getByRole('rowheader', { name: /Weighted score/ })
      .closest('tr');
    if (!scoreRow) throw new Error('row');
    const cells = within(scoreRow).getAllByRole('cell');
    expect(cells[0]?.textContent).toContain('★Best');
    expect(cells[1]?.textContent).not.toContain('Best');
    // Defensa: Linus sin puntaje; gana Grace.
    const defense = within(region)
      .getByRole('rowheader', { name: /Defense/ })
      .closest('tr');
    if (!defense) throw new Error('row');
    const defenseCells = within(defense).getAllByRole('cell');
    expect(defenseCells[0]?.textContent).toContain('Best');
    expect(defenseCells[2]?.textContent).toContain('No score');
  });

  it('links each citation chip to the evidence in the full report and renders AI text inert', async () => {
    const region = await renderReady();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    const links = within(region).getAllByRole('link', { name: /I skipped validation/ });
    const first = comparisonData().items[0]?.interviewId ?? '';
    expect(links[0]?.getAttribute('href')).toBe(`/app/interviews/${first}?ev=s.0.0#report`);
    const concern = within(region).getAllByRole('link', { name: /HU-2 · AC-1/ })[0];
    expect(concern?.getAttribute('href')).toBe(`/app/interviews/${first}?ev=c.0.0#report`);
    expect(within(region).getAllByText('+2 more in the report').length).toBe(3);
  });

  it('adds and removes candidates from the ranking and keeps the selection in the URL', async () => {
    const region = await renderReady();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compare Barbara' }));
    expect(matrixColumns(region)).toEqual(['Grace', 'Ada', 'Linus', 'Barbara']);
    const ids = comparisonData().items.map((i) => i.interviewId);
    expect(new URL(window.location.href).searchParams.get('ids')).toBe(
      [ids[0], ids[1], ids[2], ids[3]].join(','),
    );

    // Lleno (4): el quinto no entra y se avisa.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compare Ken' }));
    expect(matrixColumns(region)).toHaveLength(4);
    expect(screen.getByText(/4 candidates fit at once/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Grace from the matrix' }));
    expect(matrixColumns(region)).toEqual(['Ada', 'Linus', 'Barbara']);
  });

  it('restores a valid selection from the URL and ignores unknown ids', async () => {
    const ids = comparisonData().items.map((i) => i.interviewId);
    search.value = `ids=${ids[4] ?? ''},${ids[3] ?? ''},not-a-uuid`;
    const region = await renderReady();
    expect(matrixColumns(region)).toEqual(['Barbara', 'Ken']);
    expect(within(region).getAllByText('No narrative (the AI was unavailable)')).toHaveLength(2);
  });

  it('asks for at least two when the recruiter leaves fewer in the matrix', async () => {
    const region = await renderReady();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Grace from the matrix' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ada from the matrix' }));
    expect(region.isConnected).toBe(false);
    expect(screen.getByText(/Pick at least 2 candidates/)).toBeTruthy();
  });

  it('sorts the ranking from real header buttons with aria-sort', async () => {
    await renderReady();
    const ranking = screen.getByRole('region', { name: /Candidate ranking/ });
    const names = () =>
      within(ranking)
        .getAllByRole('rowheader')
        .map((th) => within(th).getByRole('link').textContent);
    expect(names()).toEqual(['Grace', 'Ada', 'Linus', 'Barbara', 'Ken']);
    fireEvent.click(within(ranking).getByRole('button', { name: /Sort by Candidate/ }));
    expect(names()).toEqual(['Ada', 'Barbara', 'Grace', 'Ken', 'Linus']);
    const header = within(ranking).getByRole('columnheader', { name: /Candidate/ });
    expect(header.getAttribute('aria-sort')).toBe('ascending');
  });

  it('shows the empty state with fewer than two reports', async () => {
    mockFetch([{ method: 'GET', path: COMPARE_PATH, status: 200, body: comparisonData(1) }]);
    renderWithIntl(<CandidateCompare jobId={JOB} />);
    expect(await screen.findByText('Not enough reports to compare')).toBeTruthy();
    expect(screen.getByText(/There is only 1 ready report/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows not found for another org job (404) or a malformed id without calling the API', async () => {
    mockFetch([{ method: 'GET', path: COMPARE_PATH, status: 404, body: { error: 'not_found' } }]);
    renderWithIntl(<CandidateCompare jobId={JOB} />);
    expect(await screen.findByText("We couldn't find this job")).toBeTruthy();
    cleanup();
    const fetchMock = mockFetch([]);
    renderWithIntl(<CandidateCompare jobId="not-a-uuid" />);
    expect(await screen.findByText("We couldn't find this job")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders in Spanish', async () => {
    mockFetch([{ method: 'GET', path: COMPARE_PATH, status: 200, body: comparisonData() }]);
    renderWithIntl(<CandidateCompare jobId={JOB} />, 'es');
    expect(await screen.findByRole('region', { name: /Matriz de comparación/ })).toBeTruthy();
    expect(screen.getAllByText('Mejor').length).toBeGreaterThan(0);
  });
});
