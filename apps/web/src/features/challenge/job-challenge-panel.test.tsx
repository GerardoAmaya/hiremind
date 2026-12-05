// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { challengeDetail, JOB, ORG } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { JobChallengePanel } from './job-challenge-panel';

const replace = vi.fn();
const router = { replace, push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const PATH = `/orgs/${ORG}/jobs/${JOB}/challenge`;

function renderPanel() {
  return renderWithIntl(<JobChallengePanel orgId={ORG} jobId={JOB} template="API" />);
}

beforeEach(() => {
  replace.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('JobChallengePanel', () => {
  it('explains what will be generated when there is no challenge (404)', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 404, body: { error: 'not_found', message: 'x' } },
      {
        method: 'POST',
        path: `${PATH}/generate`,
        status: 202,
        body: challengeDetail({ status: 'GENERATING', validation: [] }),
      },
    ]);
    renderPanel();
    expect(await screen.findByText('This job has no challenge yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Generate challenge' }));
    expect(await screen.findByText('Generating the challenge')).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${PATH}/generate`)).toBe(1);
  });

  it('shows the live terminal while validating and polls every 3 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const [reference] = challengeDetail().validation;
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          status: 'VALIDATING',
          attempt: 2,
          validation: reference ? [{ ...reference, logTail: 'PASS products.test.ts' }] : [],
        }),
      },
      { method: 'GET', path: PATH, status: 200, body: challengeDetail() },
    ]);
    renderPanel();
    const log = await screen.findByRole('log', { name: 'Challenge generation and validation log' });
    expect(
      within(log).getByText('hiremind challenge generate --template API --attempt 2'),
    ).toBeTruthy();
    expect(within(log).getByText('3 passed · 0 failed')).toBeTruthy();
    expect(within(log).getByText('PASS products.test.ts')).toBeTruthy();
    expect(screen.getByText('Attempt 2/3')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    expect(callsTo(fetch, 'GET', PATH)).toBe(2);
    expect(await screen.findByRole('button', { name: 'Publish challenge' })).toBeTruthy();
  });

  it('renders the review: stories, gherkin, contract, hidden test names and validation', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: challengeDetail() }]);
    renderPanel();
    expect(await screen.findByText('Inventory API')).toBeTruthy();
    expect(screen.getByText('Ready for review')).toBeTruthy();
    expect(screen.getAllByText('Given').length).toBe(3);
    expect(screen.getByText('Medium')).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('POST')).toBeTruthy();
    // Nombres de tests sin el prefijo, agrupados; nunca el código.
    expect(screen.getByText('rejects an invalid body')).toBeTruthy();
    expect(screen.getByText('3 tests')).toBeTruthy();
    expect(screen.getByText('All pass')).toBeTruthy();
    expect(screen.getByText('All fail')).toBeTruthy();
  });

  it('publishes only after confirming', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 200, body: challengeDetail() },
      {
        method: 'POST',
        path: `${PATH}/publish`,
        status: 200,
        body: challengeDetail({ status: 'PUBLISHED', publishedAt: '2026-12-03T11:00:00.000Z' }),
      },
    ]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Publish challenge' }));
    const dialog = screen.getByRole('dialog', { name: 'Publish this challenge?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(callsTo(fetch, 'POST', `${PATH}/publish`)).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Publish challenge' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Published')).toBeTruthy();
    expect(screen.getByText(/Published Dec 3, 2026/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();
    expect(callsTo(fetch, 'POST', `${PATH}/publish`)).toBe(1);
  });

  it('shows the quota message when regenerating hits 429', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 200, body: challengeDetail() },
      {
        method: 'POST',
        path: `${PATH}/generate`,
        status: 429,
        body: { error: 'quota_exceeded', message: 'x' },
      },
    ]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate' }));
    const dialog = screen.getByRole('dialog', { name: 'Regenerate the challenge?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regenerate' }));
    expect(await screen.findByText(/used up today’s challenge generations/)).toBeTruthy();
  });

  it('refetches on 409 and explains the conflict', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 200, body: challengeDetail() },
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({ status: 'PUBLISHED', publishedAt: '2026-12-03T11:00:00.000Z' }),
      },
      {
        method: 'POST',
        path: `${PATH}/publish`,
        status: 409,
        body: { error: 'conflict', message: 'x' },
      },
    ]);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Publish challenge' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText(/The challenge changed in the meantime/)).toBeTruthy();
    await waitFor(() => {
      expect(callsTo(fetch, 'GET', PATH)).toBe(2);
    });
  });

  it('shows the failure reason and lets the recruiter regenerate', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          status: 'FAILED',
          attempt: 3,
          failureReason: 'Template run passed 2 story tests',
        }),
      },
    ]);
    renderPanel();
    expect(await screen.findByText('Generation failed.')).toBeTruthy();
    expect(screen.getByText('Template run passed 2 story tests')).toBeTruthy();
    expect(screen.getByText(/3 attempts without passing validation/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeTruthy();
  });

  it('a generation stopped by the switch to technical interview is not shown as a failure', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: challengeDetail({
          status: 'FAILED',
          attempt: 0,
          failureReason: 'technical_interview_mode',
          validation: [],
        }),
      },
    ]);
    renderPanel();
    expect(await screen.findByText('Generation stopped')).toBeTruthy();
    expect(screen.getByText(/no AI was spent/)).toBeTruthy();
    expect(screen.queryByText('Generation failed.')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Generate challenge' })).toBeTruthy();
  });

  it('sends the recruiter to login when the session is gone', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 401, body: { error: 'unauthorized', message: 'x' } },
      {
        method: 'POST',
        path: '/auth/refresh',
        status: 401,
        body: { error: 'unauthorized', message: 'x' },
      },
    ]);
    renderPanel();
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(expect.stringContaining('/login?'));
    });
  });
});
