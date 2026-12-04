// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TechnicalInterviewCandidateStatus } from '@hiremind/shared';
import { candidateHome } from '@/test/defense-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateHome } from './candidate-home';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const technicalStatus = (
  extra: Partial<TechnicalInterviewCandidateStatus> = {},
): TechnicalInterviewCandidateStatus => ({
  state: 'READY',
  persona: { name: 'Diego', role: 'DEFENSE', avatarUrl: null },
  questionCount: 6,
  targetMinutes: 25,
  maxSeconds: 1680,
  roundStatus: null,
  reconnectsLeft: 2,
  ...extra,
});

function renderHome(extra: Record<string, unknown>) {
  renderWithIntl(
    <CandidateHome
      interview={candidateHome({ evaluationMode: 'TECHNICAL_INTERVIEW', ...extra })}
      titleSlot={(text) => <h1>{text}</h1>}
    />,
  );
}

describe('CandidateHome · technical interview mode', () => {
  it('shows only the behavioral round and the technical interview (no challenge or defense)', () => {
    const fetch = mockFetch([]);
    renderHome({ status: 'CONSENTED' });
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(screen.getByText('Voice technical interview')).toBeTruthy();
    expect(screen.queryByText('Voice defense')).toBeNull();
    expect(screen.queryByText('Technical challenge')).toBeNull();
    expect(callsTo(fetch, 'GET', '/candidate/technical-interview')).toBe(0);
  });

  it('links to the technical room once the behavioral round is done', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate/technical-interview',
        status: 200,
        body: technicalStatus(),
      },
    ]);
    renderHome({ status: 'TECHNICAL' });
    const title = await screen.findByText('Voice technical interview');
    const row = title.closest('li') as HTMLElement;
    const link = await within(row).findByRole('link', { name: 'Go to the technical interview' });
    expect(link.getAttribute('href')).toBe('/i/technical');
    expect(screen.getByRole('heading', { name: 'Next: technical interview.' })).toBeTruthy();
    expect(screen.getByText(/Diego will ask you a few technical questions/)).toBeTruthy();
  });

  it('offers to reconnect and marks the round done once it is evaluated', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate/technical-interview',
        status: 200,
        body: technicalStatus({
          state: 'IN_PROGRESS',
          roundStatus: 'IN_PROGRESS',
          reconnectsLeft: 1,
        }),
      },
    ]);
    renderHome({ status: 'TECHNICAL' });
    expect(await screen.findByRole('link', { name: 'Reconnect' })).toBeTruthy();
    cleanup();

    const fetch = mockFetch([]);
    renderHome({ status: 'EVALUATING' });
    const row = screen.getByText('Voice technical interview').closest('li') as HTMLElement;
    expect(within(row).getByText('Done')).toBeTruthy();
    expect(within(row).queryByRole('link')).toBeNull();
    expect(callsTo(fetch, 'GET', '/candidate/technical-interview')).toBe(0);
  });
});
