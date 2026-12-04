// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORG } from '@/test/challenge-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { GradingSettingsForm } from './grading-settings';

const PATH = `/orgs/${ORG}/settings/grading`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('GradingSettingsForm', () => {
  it('loads the setting and saves the toggle with a strict body', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: PATH, status: 200, body: { postReviewToPr: false } },
      { method: 'PUT', path: PATH, status: 200, body: { postReviewToPr: true } },
    ]);
    renderWithIntl(<GradingSettingsForm orgId={ORG} />);
    const box = (await screen.findByRole('checkbox', {
      name: 'Post the AI code review to GitHub',
    })) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByText(/Opens a PR in the candidate’s repo/)).toBeTruthy();

    fireEvent.click(box);
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(box.checked).toBe(true);
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ postReviewToPr: true });
  });

  it('reverts the toggle when saving fails', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 200, body: { postReviewToPr: true } },
      { method: 'PUT', path: PATH, status: 403, body: { error: 'forbidden', message: 'x' } },
    ]);
    renderWithIntl(<GradingSettingsForm orgId={ORG} />);
    const box = (await screen.findByRole('checkbox')) as HTMLInputElement;
    fireEvent.click(box);
    expect(await screen.findByText('Your role does not allow this action.')).toBeTruthy();
    expect(box.checked).toBe(true);
  });
});
