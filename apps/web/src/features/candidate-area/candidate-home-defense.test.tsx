// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DefenseCandidateStatus } from '@hiremind/shared';
import { candidateHome, defenseStatus } from '@/test/defense-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateHome } from './candidate-home';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderInDefense(status: Partial<DefenseCandidateStatus>) {
  const fetch = mockFetch([
    { method: 'GET', path: '/candidate/defense', status: 200, body: defenseStatus(status) },
  ]);
  renderWithIntl(
    <CandidateHome interview={candidateHome()} titleSlot={(text) => <h1>{text}</h1>} />,
  );
  return fetch;
}

async function defenseRow() {
  const title = await screen.findByText('Voice defense');
  return title.closest('li') as HTMLElement;
}

describe('CandidateHome · defense step', () => {
  it('links to the defense room when the bank is ready', async () => {
    renderInDefense({ state: 'READY' });
    const row = await defenseRow();
    const link = within(row).getByRole('link', { name: 'Go to the defense' });
    expect(link.getAttribute('href')).toBe('/i/defense');
    expect(screen.getByRole('heading', { name: 'Next: voice defense.' })).toBeTruthy();
    expect(within(row).getByText('Ready to start')).toBeTruthy();
  });

  it('offers to reconnect while reconnections are left', async () => {
    renderInDefense({ state: 'IN_PROGRESS', roundStatus: 'IN_PROGRESS', reconnectsLeft: 1 });
    const row = await defenseRow();
    expect(within(row).getByRole('link', { name: 'Reconnect' }).getAttribute('href')).toBe(
      '/i/defense',
    );
  });

  it('shows "being prepared" without a link while the bank is generated', async () => {
    renderInDefense({ state: 'PREPARING' });
    const row = await defenseRow();
    expect(within(row).getByText('Being prepared')).toBeTruthy();
    expect(within(row).getByText(/preparing your questions/)).toBeTruthy();
    expect(within(row).queryByRole('link')).toBeNull();
  });

  it('shows "unavailable" when the bank could not be generated', async () => {
    renderInDefense({ state: 'UNAVAILABLE' });
    const row = await defenseRow();
    expect(within(row).getByText('Unavailable')).toBeTruthy();
    expect(within(row).queryByRole('link')).toBeNull();
    expect(screen.getByText(/couldn't prepare your defense/)).toBeTruthy();
  });

  it('does not ask for the defense status before the interview reaches it', () => {
    const fetch = mockFetch([]);
    renderWithIntl(
      <CandidateHome
        interview={candidateHome({ status: 'GRADING' })}
        titleSlot={(text) => <h1>{text}</h1>}
      />,
    );
    const row = screen.getByText('Voice defense').closest('li') as HTMLElement;
    expect(within(row).getByText('Coming soon')).toBeTruthy();
    expect(within(row).queryByRole('link')).toBeNull();
    expect(callsTo(fetch, 'GET', '/candidate/defense')).toBe(0);
  });

  it('marks the defense done once the interview is being evaluated', () => {
    mockFetch([]);
    renderWithIntl(
      <CandidateHome
        interview={candidateHome({ status: 'EVALUATING' })}
        titleSlot={(text) => <h1>{text}</h1>}
      />,
    );
    const row = screen.getByText('Voice defense').closest('li') as HTMLElement;
    expect(within(row).getByText('Done')).toBeTruthy();
  });
});
