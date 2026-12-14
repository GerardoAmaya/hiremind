// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { candidateChallenge, contract, SHA_A, SHA_B, stories } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateChallengeView } from './candidate-challenge';

const PATH = '/candidate/challenge';
const REPO = 'https://github.com/hm-challenges/ada-1234';

function inProgress(deadlineAt: string, overrides = {}) {
  return candidateChallenge({
    status: 'IN_PROGRESS',
    title: 'Inventory API',
    businessContext: 'A small hardware store needs an inventory API to stop overselling.',
    stories,
    contract,
    githubUsername: 'octocat',
    repoUrl: REPO,
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    deadlineAt,
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('CandidateChallengeView', () => {
  it('shows the locked state when there is no challenge round yet (404)', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 404, body: { error: 'not_found', message: 'x' } },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    expect(await screen.findByText('The challenge opens after the voice round.')).toBeTruthy();
  });

  it('shows the locked state from the API status', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 200, body: candidateChallenge({ status: 'LOCKED' }) },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    expect(await screen.findByText('The challenge opens after the voice round.')).toBeTruthy();
  });

  it('shows the rules and keeps Start disabled until GitHub is linked', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 200, body: candidateChallenge({ aiAllowed: true }) },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    expect(await screen.findByText('Before you start.')).toBeTruthy();
    expect(screen.getByText(/60-minute timer starts when you press/)).toBeTruthy();
    expect(screen.getByText('You may use AI assistants.')).toBeTruthy();
    expect(screen.getByText(/counts by the time we receive it/)).toBeTruthy();
    expect(screen.getByText(/you lose write access/)).toBeTruthy();
    const start = screen.getByRole('button', { name: /Start the challenge/ });
    expect((start as HTMLButtonElement).disabled).toBe(true);
  });

  it('validates the GitHub username on the client before calling the API', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 200, body: candidateChallenge() },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    const input = await screen.findByLabelText('GitHub username');
    fireEvent.change(input, { target: { value: '-bad--name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save username' }));
    expect(await screen.findByText(/Use letters, numbers and hyphens/)).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(callsTo(fetch, 'POST', `${PATH}/github`)).toBe(0);
  });

  it('shows "user not found" on 422 and links the user on success', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 200, body: candidateChallenge() },
      {
        method: 'POST',
        path: `${PATH}/github`,
        status: 422,
        body: { error: 'validation_failed', message: 'x' },
      },
      {
        method: 'POST',
        path: `${PATH}/github`,
        status: 200,
        body: candidateChallenge({ githubUsername: 'octocat' }),
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    const input = await screen.findByLabelText('GitHub username');
    fireEvent.change(input, { target: { value: 'ghost-user' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save username' }));
    expect(await screen.findByText(/couldn't find that user on GitHub/)).toBeTruthy();

    fireEvent.change(input, { target: { value: 'octocat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save username' }));
    expect(await screen.findByText('Linked as @octocat')).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${PATH}/github`)).toBe(2);
    const start = screen.getByRole('button', { name: /Start the challenge/ });
    expect((start as HTMLButtonElement).disabled).toBe(false);
  });

  it('starts only after confirming that the timer starts now', async () => {
    const deadline = new Date(Date.now() + 3_600_000).toISOString();
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: candidateChallenge({ githubUsername: 'octocat' }),
      },
      { method: 'POST', path: `${PATH}/start`, status: 200, body: inProgress(deadline) },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    fireEvent.click(await screen.findByRole('button', { name: /Start the challenge/ }));
    const dialog = screen.getByRole('dialog', { name: 'Start now?' });
    expect(within(dialog).getByText(/timer starts as soon as you confirm/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Not yet' }));
    expect(callsTo(fetch, 'POST', `${PATH}/start`)).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /Start the challenge/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start now' }));
    expect(await screen.findByRole('timer', { name: 'Time left' })).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${PATH}/start`)).toBe(1);
  });

  it('shows the countdown, repo, invitation reminder, brief and push timeline', async () => {
    const deadline = new Date(Date.now() + 30 * 60_000).toISOString();
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgress(deadline, {
          pushes: [
            {
              sha: SHA_A,
              receivedAt: new Date(Date.now() - 50_000).toISOString(),
              late: false,
              commitCount: 2,
            },
            {
              sha: SHA_B,
              receivedAt: new Date(Date.now() - 10_000).toISOString(),
              late: false,
              commitCount: 1,
            },
          ],
        }),
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    const timer = await screen.findByRole('timer', { name: 'Time left' });
    expect(timer.textContent).toMatch(/^(30:00|29:59)$/);
    expect(
      screen
        .getByRole('link', { name: /github.com\/hm-challenges\/ada-1234/ })
        .getAttribute('href'),
    ).toBe(REPO);
    // Primero la invitación, después el repo: sin aceptarla GitHub responde 404.
    const invite = screen.getByRole('link', { name: /Accept the invitation/ });
    expect(invite.getAttribute('href')).toBe(`${REPO}/invitations`);
    const repoLink = screen.getByRole('link', { name: /github.com\/hm-challenges\/ada-1234/ });
    expect(
      invite.compareDocumentPosition(repoLink) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText(/If GitHub shows a 404/)).toBeTruthy();
    expect(screen.getByText('Story number 3')).toBeTruthy();
    const timeline = screen.getByRole('list', { name: 'Pushes received' });
    const items = within(timeline).getAllByRole('listitem');
    // El más reciente primero y marcado como el que cuenta.
    expect(items[0]?.textContent).toContain('b1c2d3e');
    expect(items[0]?.textContent).toContain('Latest on time');
    expect(items[1]?.textContent).toContain('aaaaaaa');
  });

  it('polls the push timeline every 10 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const deadline = new Date(Date.now() + 30 * 60_000).toISOString();
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 200, body: inProgress(deadline) },
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgress(deadline, {
          pushes: [
            { sha: SHA_B, receivedAt: new Date().toISOString(), late: false, commitCount: 1 },
          ],
        }),
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    expect(await screen.findByText(/No pushes received yet/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });
    expect(callsTo(fetch, 'GET', PATH)).toBe(2);
    expect(await screen.findByText('b1c2d3e')).toBeTruthy();
  });

  it('refetches as soon as the countdown reaches zero', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const deadline = new Date(Date.now() + 2_000).toISOString();
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 200, body: inProgress(deadline) },
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: candidateChallenge({
          status: 'SUBMITTED',
          githubUsername: 'octocat',
          repoUrl: REPO,
          submittedAt: deadline,
          submittedSha: SHA_A,
        }),
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    await screen.findByRole('timer', { name: 'Time left' });
    expect(callsTo(fetch, 'GET', PATH)).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    // Mucho antes del sondeo de 10 s.
    expect(callsTo(fetch, 'GET', PATH)).toBe(2);
    expect(await screen.findByText('Challenge submitted.')).toBeTruthy();
    expect(screen.getByText('aaaaaaa')).toBeTruthy();
  });

  it('shows the time-up state while the server closes the challenge', async () => {
    const past = new Date(Date.now() - 1_000).toISOString();
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: inProgress(past) }]);
    renderWithIntl(<CandidateChallengeView />);
    expect(await screen.findByText("Time's up.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit now' })).toBeNull();
  });

  it('submits only after confirming, naming the SHA that counts', async () => {
    const deadline = new Date(Date.now() + 30 * 60_000).toISOString();
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgress(deadline, {
          pushes: [
            {
              sha: SHA_A,
              receivedAt: new Date(Date.now() - 5_000).toISOString(),
              late: false,
              commitCount: 1,
            },
          ],
        }),
      },
      {
        method: 'POST',
        path: `${PATH}/submit`,
        status: 200,
        body: candidateChallenge({
          status: 'SUBMITTED',
          submittedSha: SHA_A,
          submittedAt: new Date().toISOString(),
        }),
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Submit now' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit now?' });
    expect(within(dialog).getByText(/\(aaaaaaa\) counts/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep working' }));
    expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Submit now' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('Challenge submitted.')).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(1);
  });

  it('treats a lost candidate session as an invalid link', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 401, body: { error: 'unauthorized', message: 'x' } },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    expect(await screen.findByText("We couldn't find your session.")).toBeTruthy();
  });

  it('refetches the real state on a 409 when starting', async () => {
    const deadline = new Date(Date.now() + 3_600_000).toISOString();
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: candidateChallenge({ githubUsername: 'octocat' }),
      },
      { method: 'GET', path: PATH, status: 200, body: inProgress(deadline) },
      {
        method: 'POST',
        path: `${PATH}/start`,
        status: 409,
        body: { error: 'conflict', message: 'x' },
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    fireEvent.click(await screen.findByRole('button', { name: /Start the challenge/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start now' }));
    await waitFor(() => {
      expect(callsTo(fetch, 'GET', PATH)).toBe(2);
    });
    expect(await screen.findByRole('timer', { name: 'Time left' })).toBeTruthy();
  });

  it('adapts the copy for QA challenges (tests/ and BUGS.md)', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { ...candidateChallenge(), template: 'QA' },
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    expect(await screen.findByText(/to find the bugs in an app/)).toBeTruthy();
    expect(screen.getByText(/Write automated tests in the tests\/ folder/)).toBeTruthy();
    expect(screen.getByText(/Document each bug you find in BUGS.md/)).toBeTruthy();
    expect(screen.queryByText(/hidden tests against the public contract/)).toBeNull();
  });

  it('shows the QA mission while in progress', async () => {
    const deadline = new Date(Date.now() + 3_600_000).toISOString();
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { ...inProgress(deadline), template: 'QA' },
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    const mission = await screen.findByRole('region', { name: 'Your mission' });
    expect(within(mission).getByText('BUGS.md')).toBeTruthy();
    expect(within(mission).getByText('tests/')).toBeTruthy();
  });
});

describe('delivery branch notice', () => {
  it('names the exact branch, says it exists and that main does not count', async () => {
    const deadline = new Date(Date.now() + 3_600_000).toISOString();
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgress(deadline, { deliveryBranch: 'solution' }),
      },
    ]);
    renderWithIntl(<CandidateChallengeView />);
    const note = await screen.findByTestId('delivery-branch');
    expect(note.textContent).toContain('“solution”');
    expect(note.textContent).toContain('already exists');
    expect(note.textContent).toContain('pushes to main are ignored');
  });
});
