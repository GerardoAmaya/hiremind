// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORG } from '@/test/challenge-fixtures';
import {
  accountingGrade,
  GRADE_PATH,
  HOSTILE,
  hrGrade,
  INTERVIEW,
  productRubric,
} from '@/test/grading-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { CaseEvidencePanel, CaseKeyResults } from './case-results';
import { GradeSection } from './grade-section';
import { RubricCriteria, RubricInsights } from './rubric-results';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('rubric', () => {
  it('shows each criterion on a 4-step scale with its verbatim quotes', () => {
    renderWithIntl(<RubricCriteria rubric={productRubric} idPrefix="t" />);
    expect(screen.getByRole('img', { name: 'Prioritization: level 3 of 4' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Acceptance criteria: no evidence' })).toBeTruthy();
    expect(screen.getAllByText('Solid').length).toBeGreaterThan(0);
    const quotes = screen.getByRole('list', { name: 'Verbatim quotes' });
    expect(within(quotes).getByText('“reminders first because no-shows cost 18%”')).toBeTruthy();
    expect(screen.getByText('No verifiable quote.')).toBeTruthy();
    expect(screen.getByText(/1 quote discarded \(not verbatim\)/)).toBeTruthy();
  });

  it('renders candidate quotes with markup as inert text', () => {
    const { container } = renderWithIntl(<RubricCriteria rubric={productRubric} idPrefix="t" />);
    expect(screen.getByText(`“${HOSTILE}”`)).toBeTruthy();
    expect(container.querySelector('script')).toBeNull();
    expect((window as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it('splits expected insights into covered and missed', () => {
    renderWithIntl(<RubricInsights rubric={productRubric} idPrefix="t" />);
    const section = screen.getByRole('region', { name: 'Expected key insights' });
    expect(within(section).getByText('No-shows are the main cost')).toBeTruthy();
    expect(within(section).getByText('“no-shows cost 18%”')).toBeTruthy();
    expect(within(section).getByText('Phone booking must stay')).toBeTruthy();
  });

  it('shows HR bias and compliance flags with quotes and the traps detected', async () => {
    mockFetch([{ method: 'GET', path: GRADE_PATH(ORG), status: 200, body: hrGrade() }]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);
    fireEvent.click(await screen.findByRole('tab', { name: /Bias & compliance/ }));
    const flags = screen.getByRole('region', {
      name: 'Bias and compliance flags in the candidate’s text (1)',
    });
    expect(within(flags).getByText('Gendered wording')).toBeTruthy();
    expect(within(flags).getByText('“we need a strong salesman”')).toBeTruthy();
    const traps = screen.getByRole('region', { name: 'Case traps detected: 1 of 2' });
    expect(within(traps).getByText('Detected')).toBeTruthy();
    expect(within(traps).getByText('Not detected')).toBeTruthy();
    expect(within(traps).getByText('Labor compliance')).toBeTruthy();
  });
});

describe('case', () => {
  const score = accountingGrade().case!.key!;

  it('tabulates matched, missed and extra items against the key', () => {
    renderWithIntl(<CaseKeyResults score={score} />);
    expect(screen.getByText('75.0')).toBeTruthy();
    expect(screen.getByText('2 of 3 detected')).toBeTruthy();

    const parts = screen.getByRole('table', { name: 'Score by part' });
    const cell = within(parts).getByText('100%', { selector: 'td' });
    expect(cell.className).toContain('text-right');
    expect(cell.className).toContain('font-mono');

    const matched = screen.getByRole('table', { name: 'Matched with the key (2)' });
    const lb = within(matched).getByRole('row', { name: /LB-002/ });
    expect(within(lb).getByText('Wrong')).toBeTruthy();
    expect(within(lb).getAllByText('Correct')).toHaveLength(1);

    const missed = screen.getByRole('table', { name: 'Missed (1)' });
    expect(within(missed).getByText('BK-003')).toBeTruthy();
    const extra = screen.getByRole('table', { name: 'Extra, not in the key (1)' });
    expect(within(extra).getByText('BK-099')).toBeTruthy();
    expect(within(extra).getByText('Not in key')).toBeTruthy();
  });

  it('shows workbook method signals', () => {
    renderWithIntl(<CaseEvidencePanel evidence={accountingGrade().case!.evidence} />);
    expect(screen.getByRole('meter', { name: 'Formulas: 60% of filled cells' })).toBeTruthy();
    expect(screen.getByText('120 formula cells')).toBeTruthy();
    expect(screen.getByText('80 typed values')).toBeTruthy();
    expect(screen.getByText(/links to external files/)).toBeTruthy();
  });

  it('wires the case tabs and explains a skipped writing part', async () => {
    mockFetch([{ method: 'GET', path: GRADE_PATH(ORG), status: 200, body: accountingGrade() }]);
    renderWithIntl(<GradeSection orgId={ORG} interviewId={INTERVIEW} />);
    expect(await screen.findByRole('table', { name: 'Matched with the key (2)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Writing' }));
    expect(screen.getByText('The AI rubric was skipped.')).toBeTruthy();
    expect(screen.getAllByText('budget_exceeded').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    expect(screen.getByText('Workbook method signals')).toBeTruthy();
  });
});
