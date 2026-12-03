// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { challengeDetail, JOB, ORG } from '@/test/challenge-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { productCase, qaBugs } from '@/test/roles-fixtures';
import { JobChallengePanel } from './job-challenge-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const PATH = `/orgs/${ORG}/jobs/${JOB}/challenge`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('JobChallengePanel · QA', () => {
  it('shows the seeded bugs as recruiter-only, with severity and detection', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          template: 'QA',
          validation: [
            {
              purpose: 'VALIDATE_QA',
              outcome: 'completed',
              passed: 9,
              failed: 3,
              ok: false,
              logTail: 'variant BUG-1: all tests passed',
              finishedAt: '2026-12-03T10:06:00.000Z',
            },
          ],
          qa: { bugs: qaBugs },
        }),
      },
    ]);
    renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="QA" />);

    const section = await screen.findByRole('region', { name: /Seeded bugs/ });
    expect(within(section).getByText('Recruiter only')).toBeTruthy();
    expect(within(section).getByText('Reference tests detect 1 of 3.')).toBeTruthy();
    // Orden numérico: BUG-1, BUG-2, BUG-10.
    const keys = within(section)
      .getAllByText(/^BUG-\d+$/)
      .map((el) => el.textContent);
    expect(keys).toEqual(['BUG-1', 'BUG-2', 'BUG-10']);
    expect(within(section).getByText('Negative stock accepted')).toBeTruthy();
    expect(within(section).getByText('High')).toBeTruthy();
    expect(within(section).getByText('Breaks HU-1 · AC-1')).toBeTruthy();
    expect(within(section).getByText('Detected')).toBeTruthy();
    expect(within(section).getByText('Not detected')).toBeTruthy();
    expect(within(section).getByText('Pending')).toBeTruthy();

    // Validación de una sola corrida VALIDATE_QA con resultado por falla.
    expect(
      screen.getAllByText('Reference tests vs. correct app and each bug').length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole('list', { name: 'Result per seeded bug' })).toBeTruthy();
    expect(screen.getByText('9 passed · 3 failed')).toBeTruthy();
    // El contrato y las HUs de F4 siguen visibles.
    expect(screen.getByText('Public contract')).toBeTruthy();
  });
});

describe('JobChallengePanel · PRODUCT', () => {
  it('renders the case, the stakeholder and the hidden rubric without a runner', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          type: 'DELIVERABLE',
          template: 'PRODUCT',
          title: productCase.title,
          businessContext: null,
          stories: [],
          contract: [],
          hiddenTestNames: [],
          validation: [],
          product: productCase,
        }),
      },
    ]);
    renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="PRODUCT" />);

    expect(await screen.findByText('Marta Ruiz')).toBeTruthy();
    expect(screen.getByText('Operations director')).toBeTruthy();
    expect(screen.getByText(/gave up after waiting 12 minutes/)).toBeTruthy();
    expect(screen.getByRole('cell', { name: '18%' })).toBeTruthy();
    expect(screen.getByText('B-8')).toBeTruthy();
    expect(screen.getByText('Must work with the current PMS')).toBeTruthy();

    const rubric = screen.getByRole('region', { name: 'Rubric' });
    expect(within(rubric).getByText('Hidden from candidate')).toBeTruthy();
    expect(
      within(rubric).getByRole('meter', { name: 'Prioritization: 40% of the score' }),
    ).toBeTruthy();
    expect(within(rubric).getByText('Data-driven and explicit')).toBeTruthy();
    const insights = screen.getByRole('region', { name: 'Expected insights' });
    expect(within(insights).getByText(/Reminders attack no-shows/)).toBeTruthy();

    // Sin terminal del runner ni validación en sandbox.
    expect(screen.queryByText('Sandbox validation')).toBeNull();
    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.getByRole('button', { name: 'Publish challenge' })).toBeTruthy();
  });
});
