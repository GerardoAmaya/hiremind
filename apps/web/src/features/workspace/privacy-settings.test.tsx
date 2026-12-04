// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORG } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { PrivacySettingsForm } from './privacy-settings';

const PATH = `/orgs/${ORG}/settings/privacy`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PrivacySettingsForm', () => {
  it('loads retention and feedback, then saves a strict body', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { retentionDays: 90, candidateFeedback: false },
      },
      {
        method: 'PUT',
        path: PATH,
        status: 200,
        body: { retentionDays: 30, candidateFeedback: true },
      },
    ]);
    renderWithIntl(<PrivacySettingsForm orgId={ORG} />);
    const days = (await screen.findByLabelText('Retention')) as HTMLInputElement;
    expect(days.value).toBe('90');
    const save = screen.getByRole('button', { name: 'Save privacy settings' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(days, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show candidates a summary' }));
    fireEvent.click(save);
    expect(await screen.findByText('Saved')).toBeTruthy();
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      retentionDays: 30,
      candidateFeedback: true,
    });
  });

  it('rejects retention outside the contract range without calling the API', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { retentionDays: 90, candidateFeedback: false },
      },
    ]);
    renderWithIntl(<PrivacySettingsForm orgId={ORG} />);
    const days = await screen.findByLabelText('Retention');
    fireEvent.change(days, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save privacy settings' }));
    expect(await screen.findByText('Use a whole number of days between 7 and 730.')).toBeTruthy();
    expect(callsTo(fetch, 'PUT', PATH)).toBe(0);
  });

  it('shows the role error when a non-owner tries to save', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: { retentionDays: 90, candidateFeedback: false },
      },
      { method: 'PUT', path: PATH, status: 403, body: { error: 'forbidden', message: 'x' } },
    ]);
    renderWithIntl(<PrivacySettingsForm orgId={ORG} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Show candidates a summary' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save privacy settings' }));
    expect(await screen.findByText('Your role does not allow this action.')).toBeTruthy();
  });
});
