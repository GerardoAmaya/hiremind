// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  accountingKey,
  accountingScenario,
  auditKey,
  auditScenario,
  hrScenario,
} from '@/test/case-fixtures';
import { challengeDetail, JOB, ORG } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { downloads } from './finance-ui';
import { JobChallengePanel } from './job-challenge-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const PATH = `/orgs/${ORG}/jobs/${JOB}/challenge`;
const base = { stories: [], contract: [], hiddenTestNames: [], validation: [] };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('JobChallengePanel · ACCOUNTING', () => {
  it('shows the scenario, the hidden errors and the debit/credit key, and downloads the workbook', async () => {
    const open = vi.spyOn(downloads, 'open').mockImplementation(() => undefined);
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          ...base,
          type: 'CASE',
          template: 'ACCOUNTING',
          title: accountingScenario.title,
          accounting: { case: accountingScenario, key: accountingKey, workbookAvailable: true },
        }),
      },
      {
        method: 'GET',
        path: `${PATH}/workbook`,
        status: 200,
        body: {
          url: 'https://r2.example.com/case.xlsx?sig=abc',
          expiresAt: '2026-12-03T10:05:00.000Z',
        },
      },
    ]);
    renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="ACCOUNTING" />);

    expect(await screen.findByText('Medisur Distribuciones')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Chart of accounts' })).toBeTruthy();
    expect(screen.getByText('October 2026')).toBeTruthy();

    const errors = screen.getByRole('region', { name: /Seeded errors · 5/ });
    expect(within(errors).getByText('Recruiter only')).toBeTruthy();
    expect(within(errors).getByText('Outstanding check')).toBeTruthy();
    expect(within(errors).getByText('$5,400.50')).toBeTruthy();

    const key = screen.getByRole('region', { name: /Answer key/ });
    const entries = within(key).getByRole('table', { name: 'Adjusting entries' });
    expect(within(entries).getByText(/Record October bank fee/)).toBeTruthy();
    // Debe y Haber en columnas, montos en mono alineados a la derecha.
    const amounts = within(entries).getAllByText('$45.00');
    expect(amounts).toHaveLength(2);
    expect(amounts[0]?.className).toMatch(/text-right/);
    expect(within(key).getByText('Also accepted: LB-0018')).toBeTruthy();

    expect(screen.getByRole('region', { name: /Rubric/ })).toBeTruthy();
    expect(screen.getAllByText('Hidden from candidate').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Download workbook/ }));
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith('https://r2.example.com/case.xlsx?sig=abc');
    });
    expect(callsTo(fetch, 'GET', `${PATH}/workbook`)).toBe(1);
  });

  it('never navigates to a non-https signed URL', async () => {
    const open = vi.spyOn(downloads, 'open').mockImplementation(() => undefined);
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          ...base,
          type: 'CASE',
          template: 'ACCOUNTING',
          accounting: { case: accountingScenario, key: null, workbookAvailable: true },
        }),
      },
      {
        method: 'GET',
        path: `${PATH}/workbook`,
        status: 200,
        body: { url: 'http://evil.example.com/x.xlsx', expiresAt: '2026-12-03T10:05:00.000Z' },
      },
    ]);
    renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="ACCOUNTING" />);
    expect(await screen.findByText(/key couldn't be decrypted/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Download workbook/ }));
    expect(await screen.findByText(/couldn't get the download link/)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });
});

describe('JobChallengePanel · AUDIT', () => {
  it('shows the RCM, the approval policy, the seeded deviations and the key', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          ...base,
          type: 'CASE',
          template: 'AUDIT',
          audit: { case: auditScenario, key: auditKey, workbookAvailable: true },
        }),
      },
    ]);
    renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="AUDIT" />);

    const rcm = await screen.findByRole('table', { name: 'Risk and control matrix' });
    expect(within(rcm).getByText('Invoices above the threshold require a PO.')).toBeTruthy();
    expect(within(rcm).getAllByText('Per transaction').length).toBeGreaterThan(0);
    expect(screen.getByText('Procure to pay')).toBeTruthy();
    expect(screen.getByText('$1,000.00')).toBeTruthy();

    const deviations = screen.getByRole('region', { name: /Seeded deviations · 5/ });
    expect(within(deviations).getByText('Split invoice')).toBeTruthy();
    const key = screen.getByRole('region', { name: /Answer key/ });
    expect(within(key).getByText('FAC-0112')).toBeTruthy();
    expect(within(key).getByText('Also accepted: FAC-0118')).toBeTruthy();
    expect(within(key).getByText('240 transactions in the workbook')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download workbook/ })).toBeTruthy();
  });
});

describe('JobChallengePanel · HR', () => {
  it('shows the request, the three profiles and the hidden rubric, insights and traps', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          ...base,
          type: 'DELIVERABLE',
          template: 'HR',
          hr: hrScenario,
        }),
      },
    ]);
    renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="HR" />);

    expect(await screen.findByText(/ideally under 30/)).toBeTruthy();
    const profiles = screen.getByRole('region', { name: /Candidate profiles/ });
    expect(
      within(profiles)
        .getAllByRole('listitem')
        .filter((li) => /P-\d/.test(li.textContent)),
    ).toHaveLength(3);
    expect(screen.getByRole('region', { name: /Rubric/ })).toBeTruthy();
    expect(screen.getByRole('region', { name: /Expected insights/ })).toBeTruthy();
    const traps = screen.getByRole('region', { name: /Hidden traps/ });
    expect(within(traps).getByText('Bias')).toBeTruthy();
    expect(within(traps).getByText('Labor compliance')).toBeTruthy();
    expect(screen.getAllByText('Hidden from candidate').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByRole('button', { name: /Download workbook/ })).toBeNull();
  });

  it('explains what the HR generation produces when there is no challenge yet', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 404, body: { error: 'not_found', message: 'x' } },
    ]);
    renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="HR" />);
    expect(await screen.findByText(/HR template, the AI generates/)).toBeTruthy();
    expect(screen.getByText(/Hidden bias and labor-compliance traps/)).toBeTruthy();
  });
});
