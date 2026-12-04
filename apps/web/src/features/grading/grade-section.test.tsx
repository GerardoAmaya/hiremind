// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { GradeEvent } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORG } from '@/test/challenge-fixtures';
import {
  accountingGrade,
  codeGrade,
  GRADE_PATH,
  INTERVIEW,
  progress,
  qaGrade,
} from '@/test/grading-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { GradeSection } from './grade-section';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
// Sondeo rápido en los tests (la app usa ~2 s).
vi.mock('@/lib/grading/grading', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/grading/grading')>()),
  GRADE_POLL_MS: 5,
}));

const PATH = GRADE_PATH(ORG);
const ev = (
  seq: number,
  step: GradeEvent['step'],
  message: string,
  level: GradeEvent['level'] = 'info',
): GradeEvent => ({
  seq,
  at: `2026-12-03T10:00:0${seq}.000Z`,
  step,
  level,
  message,
});

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reduce && query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('GradeSection · status', () => {
  it('explains that the challenge is not graded yet on 404', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 404 }]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);
    expect(await screen.findByText('The challenge hasn’t been graded yet.')).toBeTruthy();
    expect(screen.getByText('Recruiter only')).toBeTruthy();
  });

  it('streams progress events into the live terminal and then shows the grade', async () => {
    stubReducedMotion(false);
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: codeGrade({ status: 'RUNNING', score: null }),
      },
      { method: 'GET', path: PATH, status: 200, body: codeGrade() },
      {
        method: 'GET',
        path: `${PATH}/events?after=0`,
        status: 200,
        body: progress({
          events: [ev(1, 'queued', 'grade queued'), ev(2, 'runner_dispatched', 'runner started')],
          logTail: 'PASS orders.spec.ts\n\n  12 tests passed',
          cursor: 2,
        }),
      },
      {
        method: 'GET',
        path: `${PATH}/events?after=2`,
        status: 200,
        body: progress({
          events: [ev(3, 'runner_completed', 'runner finished')],
          logTail: 'PASS orders.spec.ts\n\n  12 tests passed',
          cursor: 3,
        }),
      },
      {
        method: 'GET',
        path: `${PATH}/events?after=3`,
        status: 200,
        body: progress({
          status: 'READY',
          events: [ev(4, 'finalized', 'grade ready')],
          cursor: 4,
        }),
      },
    ]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);

    const log = await screen.findByRole('log', { name: 'Grading log' });
    expect(await within(log).findByText(/Queued — grade queued/)).toBeTruthy();
    expect(within(log).getByText(/Runner dispatched — runner started/)).toBeTruthy();
    expect(log.querySelector('pre')?.textContent).toContain('12 tests passed');
    // Pasos: los dos primeros hechos, el tercero en curso.
    const steps = screen.getByRole('list', { name: 'Steps' });
    expect(within(steps).getByText('Runner finished', { exact: false })).toBeTruthy();

    // El sondeo continúa con el cursor y, al llegar READY, se pide la vista completa.
    expect(await screen.findByText('Challenge score')).toBeTruthy();
    expect(screen.queryByRole('log', { name: 'Grading log' })).toBeNull();
    expect(callsTo(fetch, 'GET', `${PATH}/events?after=2`)).toBe(1);
    expect(callsTo(fetch, 'GET', `${PATH}/events?after=3`)).toBe(1);
    expect(callsTo(fetch, 'GET', PATH)).toBe(2);
  });

  it('keeps the active step static with reduced motion', async () => {
    stubReducedMotion(true);
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: codeGrade({ status: 'PENDING', score: null }),
      },
      {
        method: 'GET',
        path: `${PATH}/events?after=0`,
        status: 200,
        body: progress({ status: 'PENDING', events: [ev(1, 'queued', 'queued')], cursor: 1 }),
      },
      {
        method: 'GET',
        path: `${PATH}/events?after=1`,
        status: 200,
        body: progress({ status: 'PENDING', cursor: 1 }),
      },
    ]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);
    const steps = await screen.findByRole('list', { name: 'Steps' });
    const active = await waitFor(() => {
      const el = steps.querySelector('[aria-current="step"]');
      if (!el?.textContent?.includes('Runner dispatched')) throw new Error('not yet');
      return el;
    });
    expect(active.textContent).toContain('…');
    expect(active.textContent).toContain('Runner dispatched');
  });

  it('shows the failure and retries after confirmation', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: codeGrade({
          status: 'FAILED',
          score: null,
          failureReason: 'runner_timeout <b>x</b>',
        }),
      },
      {
        method: 'POST',
        path: `${PATH}/retry`,
        status: 202,
        body: codeGrade({ status: 'PENDING', attempt: 2, score: null }),
      },
      {
        method: 'GET',
        path: `${PATH}/events?after=0`,
        status: 200,
        body: progress({ status: 'PENDING', cursor: 0 }),
      },
    ]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);

    expect(await screen.findByText('Grading failed.')).toBeTruthy();
    expect(screen.getByText('runner_timeout <b>x</b>')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry grading' }));
    const dialog = screen.getByRole('dialog', { name: 'Retry grading?' });
    expect(callsTo(fetch, 'POST', `${PATH}/retry`)).toBe(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));

    // Intento 2 en curso: terminal en vivo y sin botón de reintento.
    expect(await screen.findByRole('log', { name: 'Grading log' })).toBeTruthy();
    expect(screen.getByText('grader // attempt 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry grading' })).toBeNull();
    expect(callsTo(fetch, 'POST', `${PATH}/retry`)).toBe(1);
  });

  it('explains a 409 on retry without leaving the dialog busy', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: codeGrade({ status: 'FAILED', score: null }),
      },
      {
        method: 'POST',
        path: `${PATH}/retry`,
        status: 409,
        body: { error: 'conflict', message: 'x' },
      },
    ]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry grading' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByText('This grade can’t be retried in its current state.'),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'Retry grading' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('flags a partial grade and names the skipped AI parts', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: accountingGrade() }]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);
    const skipped = await screen.findByRole('list', { name: 'Skipped parts' });
    expect(within(skipped).getByText('Written analysis')).toBeTruthy();
    expect(within(skipped).getByText('budget_exceeded')).toBeTruthy();
    expect(screen.getAllByText('Partial').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Retry grading' })).toBeTruthy();
  });
});

describe('GradeSection · overview and tabs', () => {
  it('shows the score, weights and prompt versions, then switches tabs with the keyboard', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: codeGrade() }]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);

    expect(await screen.findByText('72')).toBeTruthy();
    const ledger = screen.getByRole('table', { name: 'Score by part' });
    expect(within(ledger).getByRole('rowheader', { name: /Hidden tests/ })).toBeTruthy();
    expect(within(ledger).getByText('60%')).toBeTruthy();
    expect(within(ledger).getByText('+45.0')).toBeTruthy();
    expect(screen.getByText(/code-review@1/)).toBeTruthy();

    const tablist = screen.getByRole('tablist', { name: 'Grade detail' });
    const testsTab = within(tablist).getByRole('tab', { name: 'Tests' });
    expect(testsTab.getAttribute('aria-selected')).toBe('true');
    // Criterio con un test fallido desplegable.
    expect(screen.getByText('1 failing test')).toBeTruthy();
    expect(screen.getByText('returns 404 for another tenant')).toBeTruthy();

    fireEvent.keyDown(testsTab, { key: 'ArrowRight' });
    expect(
      within(tablist).getByRole('tab', { name: 'Static signals' }).getAttribute('aria-selected'),
    ).toBe('true');
    expect(screen.getByText('src/config.ts:')).toBeTruthy();
    expect(screen.getByText('aws-access-key')).toBeTruthy();
    expect(screen.getByText('1 high')).toBeTruthy();
    expect(screen.getByText('62% line coverage')).toBeTruthy();
    // Commits con asunto escapado y truncado.
    const commits = screen.getByRole('list', { name: 'Commits, oldest first' });
    expect(within(commits).getByText('aaaaaaa')).toBeTruthy();
    expect(commits.querySelector('script')).toBeNull();
  });

  it('renders the QA matrix by result with the score math and BUGS.md quotes', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: qaGrade() }]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);

    const matrix = await screen.findByRole('table', { name: 'Seeded bugs by result' });
    const rows = within(matrix).getAllByRole('row').slice(1);
    // Orden numérico y resultado en su columna.
    expect(within(rows[0]!).getByText('BUG-1')).toBeTruthy();
    expect(within(rows[0]!).getByText('Caught', { selector: 'span' })).toBeTruthy();
    expect(within(rows[1]!).getByText('BUG-2')).toBeTruthy();
    expect(within(rows[1]!).getByText('Missed', { selector: 'span' })).toBeTruthy();
    expect(within(rows[0]!).getByText('High')).toBeTruthy();

    expect(screen.getByText('False positives (1)')).toBeTruthy();
    expect(screen.getByText('tests/cart.spec.ts > cart > rounds totals')).toBeTruthy();
    const math = screen.getByRole('region', { name: 'How the score is computed' });
    expect(within(math).getByText('Caught weight / total weight')).toBeTruthy();
    expect(within(math).getByText('3 / 5')).toBeTruthy();
    expect(within(math).getByText('−1')).toBeTruthy();
    expect(within(math).getByText('40.0')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'BUGS.md' }));
    expect(screen.getByText('“Stock can go below zero”')).toBeTruthy();
    expect(screen.getByText('No match')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Code review/ }));
    expect(screen.getByRole('navigation', { name: 'Changed files' })).toBeTruthy();
  });
});
