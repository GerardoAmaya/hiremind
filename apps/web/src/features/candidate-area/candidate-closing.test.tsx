// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateFeedbackPanel, DataDeletionPanel } from './candidate-closing';

const HOSTILE = '<img src=x onerror="window.__pwned=true">';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CandidateFeedbackPanel', () => {
  it('shows a kind summary with no scores or internal wording', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate/feedback',
        status: 200,
        body: {
          state: 'ready',
          feedback: {
            language: 'en',
            strengths: ['You explained your decisions clearly.'],
            growthAreas: [`Think about who can read each record. ${HOSTILE}`],
            closing: 'Thank you for your time.',
            generatedAt: '2026-12-03T12:00:00.000Z',
          },
        },
      },
    ]);
    renderWithIntl(<CandidateFeedbackPanel />);
    expect(await screen.findByText('You explained your decisions clearly.')).toBeTruthy();
    expect(screen.getByText('What went well, and where to grow')).toBeTruthy();
    expect(document.body.textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
    const text = document.body.textContent ?? '';
    for (const internal of ['verdict', 'Verdict', 'score', 'hire', '/ 100']) {
      expect(text).not.toContain(internal);
    }
  });

  it('renders nothing when the company did not enable it', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        path: '/candidate/feedback',
        status: 200,
        body: { state: 'unavailable', feedback: null },
      },
    ]);
    const { container } = renderWithIntl(<CandidateFeedbackPanel />);
    await vi.waitFor(() => {
      expect(callsTo(fetch, 'GET', '/candidate/feedback')).toBe(1);
    });
    expect(container.textContent).toBe('');
  });
});

describe('DataDeletionPanel', () => {
  it('explains, requires the typed word and ends in a scheduled state', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        path: '/candidate/data-deletion',
        status: 200,
        body: { state: 'none', requestedAt: null, completedAt: null },
      },
      {
        method: 'POST',
        path: '/candidate/data-deletion',
        status: 202,
        body: { state: 'scheduled', requestedAt: '2026-12-03T12:00:00.000Z', completedAt: null },
      },
    ]);
    renderWithIntl(<DataDeletionPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete my data' }));
    expect(await screen.findByText('Voice recordings')).toBeTruthy();
    expect(screen.getByText(/can’t be undone/)).toBeTruthy();

    const input = screen.getByLabelText('Type DELETE to confirm');
    fireEvent.change(input, { target: { value: 'delete' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete my data' }));
    expect(await screen.findByText('Type DELETE exactly, in capital letters.')).toBeTruthy();
    expect(callsTo(fetch, 'POST', '/candidate/data-deletion')).toBe(0);

    fireEvent.change(input, { target: { value: 'DELETE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete my data' }));
    expect(await screen.findByText('✓ Deletion scheduled')).toBeTruthy();
    expect(screen.getByText(/We received your request on Dec 3, 2026/)).toBeTruthy();
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ confirm: 'DELETE' });
  });

  it('shows the final state directly when deletion was already requested', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate/data-deletion',
        status: 200,
        body: {
          state: 'completed',
          requestedAt: '2026-12-01T12:00:00.000Z',
          completedAt: '2026-12-02T12:00:00.000Z',
        },
      },
    ]);
    renderWithIntl(<DataDeletionPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete my data' }));
    expect(await screen.findByText('✓ Data deleted')).toBeTruthy();
    expect(screen.queryByLabelText('Type DELETE to confirm')).toBeNull();
  });

  it('explains the rate limit', async () => {
    mockFetch([
      {
        method: 'GET',
        path: '/candidate/data-deletion',
        status: 200,
        body: { state: 'none', requestedAt: null, completedAt: null },
      },
      {
        method: 'POST',
        path: '/candidate/data-deletion',
        status: 429,
        body: { error: 'rate_limited', message: 'x' },
      },
    ]);
    renderWithIntl(<DataDeletionPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete my data' }));
    fireEvent.change(await screen.findByLabelText('Type DELETE to confirm'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete my data' }));
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy();
  });
});
