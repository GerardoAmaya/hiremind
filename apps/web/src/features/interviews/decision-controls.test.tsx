// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Interview, SessionResponse } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import { ORG, UUID } from '@/test/challenge-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { DecisionActions, DecisionChip } from './decision-controls';

const session: SessionResponse = {
  user: { id: UUID(1), email: 'o@acme.test', name: 'Olga', locale: 'en' },
  organization: { id: ORG, name: 'Acme', slug: 'acme' },
  role: 'RECRUITER',
};

const ID = UUID(7);
const PATH = `/orgs/${ORG}/interviews/${ID}/decision`;
const now = '2026-12-04T10:00:00.000Z';

const interview: Interview = {
  id: ID,
  jobId: UUID(2),
  candidateId: UUID(3),
  jobTitle: 'Backend',
  candidateName: 'Ada',
  status: 'BEHAVIORAL',
  linkExpiresAt: now,
  consentedAt: now,
  decision: 'PENDING',
  decisionReason: null,
  decidedAt: null,
  createdAt: now,
};

function renderActions(current: Interview = interview) {
  const onChange = vi.fn();
  const onError = vi.fn();
  renderWithIntl(
    <SessionProvider value={session}>
      <DecisionActions interview={current} onChange={onChange} onError={onError} />
    </SessionProvider>,
  );
  return { onChange, onError };
}

function bodyOf(fetch: ReturnType<typeof mockFetch>): unknown {
  const call = fetch.mock.calls.find(([input]) => input === `/api/v1${PATH}`);
  return JSON.parse(String(call?.[1]?.body));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DecisionChip', () => {
  it('shows the decision as text, not only color', () => {
    renderWithIntl(<DecisionChip decision="REJECTED" />, 'es');
    expect(screen.getByText('Descartado')).toBeTruthy();
  });

  it('labels advanced and hired decisions', () => {
    renderWithIntl(
      <>
        <DecisionChip decision="ADVANCED" />
        <DecisionChip decision="HIRED" />
      </>,
      'es',
    );
    expect(screen.getByText('Avanzado')).toBeTruthy();
    expect(screen.getByText('Contratado')).toBeTruthy();
  });
});

describe('DecisionActions', () => {
  it('discards with a trimmed reason and the notify flag, warning that it cancels', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: PATH,
        status: 200,
        body: { ...interview, status: 'CANCELLED', decision: 'REJECTED', decidedAt: now },
      },
    ]);
    const { onChange } = renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Discard Ada' }));
    expect(screen.getByText(/still in progress: discarding cancels it/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reason (optional)'), {
      target: { value: '  Not a fit  ' },
    });
    fireEvent.click(screen.getByLabelText(/Notify the candidate/));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, discard' }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'REJECTED' }),
        'discarded',
      );
    });
    expect(bodyOf(fetch)).toEqual({
      decision: 'REJECTED',
      reason: 'Not a fit',
      notifyCandidate: true,
    });
  });

  it('does not notify by default and omits an empty reason', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: PATH,
        status: 200,
        body: { ...interview, decision: 'REJECTED', decidedAt: now },
      },
    ]);
    renderActions({ ...interview, status: 'COMPLETED' });
    fireEvent.click(screen.getByRole('button', { name: 'Discard Ada' }));
    expect(screen.queryByText(/still in progress/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, discard' }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalled();
    });
    expect(bodyOf(fetch)).toEqual({ decision: 'REJECTED', notifyCandidate: false });
  });

  it('undoes a discard back to PENDING', async () => {
    const fetch = mockFetch([{ method: 'POST', path: PATH, status: 200, body: interview }]);
    const { onChange } = renderActions({
      ...interview,
      status: 'CANCELLED',
      decision: 'REJECTED',
      decidedAt: now,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Undo discarding Ada' }));
    expect(screen.getByText(/stays cancelled/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(expect.anything(), 'undone');
    });
    expect(bodyOf(fetch)).toEqual({ decision: 'PENDING' });
  });

  it('advances with an optional reason and never offers to notify the candidate', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: PATH,
        status: 200,
        body: { ...interview, decision: 'ADVANCED', decidedAt: now },
      },
    ]);
    const { onChange } = renderActions();
    // En curso: se puede avanzar, todavía no contratar.
    expect(screen.queryByRole('button', { name: 'Hire Ada' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Advance Ada' }));
    expect(screen.getByRole('heading', { name: 'Advance Ada to the next stage?' })).toBeTruthy();
    expect(screen.queryByLabelText(/Notify the candidate/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Reason (optional)'), {
      target: { value: '  Strong system design  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, advance' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'ADVANCED' }),
        'advanced',
      );
    });
    expect(bodyOf(fetch)).toEqual({ decision: 'ADVANCED', reason: 'Strong system design' });
  });

  it('hires only after the evaluation is completed, behind a confirmation', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: PATH,
        status: 200,
        body: { ...interview, status: 'COMPLETED', decision: 'HIRED', decidedAt: now },
      },
    ]);
    const { onChange } = renderActions({ ...interview, status: 'COMPLETED', decision: 'ADVANCED' });
    // Ya avanzado: no se vuelve a avanzar; contratar, descartar o deshacer.
    expect(screen.queryByRole('button', { name: 'Advance Ada' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Discard Ada' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo the decision on Ada' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hire Ada' }));
    expect(screen.getByRole('heading', { name: 'Hire Ada for this job?' })).toBeTruthy();
    // Volver no envía nada.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Hire Ada' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, hire' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'HIRED' }),
        'hired',
      );
    });
    expect(bodyOf(fetch)).toEqual({ decision: 'HIRED' });
  });

  it('a hired candidate only offers undo, back to no decision', async () => {
    const fetch = mockFetch([
      { method: 'POST', path: PATH, status: 200, body: { ...interview, status: 'COMPLETED' } },
    ]);
    const { onChange } = renderActions({
      ...interview,
      status: 'COMPLETED',
      decision: 'HIRED',
      decidedAt: now,
    });
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Undo the decision on Ada',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo the decision on Ada' }));
    expect(screen.getByRole('heading', { name: 'Undo the decision on Ada?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(expect.anything(), 'undone');
    });
    expect(bodyOf(fetch)).toEqual({ decision: 'PENDING' });
  });

  it('a cancelled interview cannot advance or be hired (same rules as the API)', () => {
    mockFetch([]);
    renderActions({ ...interview, status: 'CANCELLED' });
    expect(screen.queryByRole('button', { name: 'Advance Ada' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hire Ada' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Discard Ada' })).toBeTruthy();
  });

  it('labels the buttons in Spanish', () => {
    mockFetch([]);
    renderWithIntl(
      <SessionProvider value={session}>
        <DecisionActions
          interview={{ ...interview, status: 'COMPLETED' }}
          onChange={vi.fn()}
          onError={vi.fn()}
        />
      </SessionProvider>,
      'es',
    );
    expect(screen.getByRole('button', { name: 'Avanzar a Ada' }).textContent).toBe('Avanzar');
    expect(screen.getByRole('button', { name: 'Contratar a Ada' }).textContent).toBe('Contratar');
  });

  it('reports API errors to the caller', async () => {
    mockFetch([
      { method: 'POST', path: PATH, status: 409, body: { error: 'conflict', message: 'x' } },
    ]);
    const { onError } = renderActions();
    fireEvent.click(screen.getByRole('button', { name: 'Discard Ada' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, discard' }));
    await waitFor(() => {
      expect(onError).toHaveBeenCalledWith('conflict');
    });
  });
});
