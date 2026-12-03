// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ProductDeliverableDraft } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupKey } from '@/lib/deliverable/deliverable';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { candidateDeliverable, inProgressDeliverable } from '@/test/roles-fixtures';
import { CandidateDeliverableView } from './candidate-deliverable';

const PATH = '/candidate/deliverable';
const INTERVIEW_ID = '00000000-0000-4000-8000-000000000042';
const interview = {
  method: 'GET',
  path: '/candidate/interview',
  status: 200,
  body: {
    interviewId: INTERVIEW_ID,
    status: 'CHALLENGE',
    candidateName: 'Ada',
    organizationName: 'Acme',
    jobTitle: 'Product owner',
    language: 'en',
    challengeMinutes: 60,
    behavioralPersona: { name: 'Lucía', avatarUrl: null },
    consentRequired: false,
    linkExpiresAt: '2026-12-10T10:00:00.000Z',
  },
};

const story = (n: number) => ({
  title: `Reminder story ${n}`,
  narrative: `As a patient I want reminder ${n} so that I don't miss my visit.`,
  criteria: [{ given: 'an appointment tomorrow', when: 'it is 6pm', then: 'I get an SMS' }],
  backlogRefs: [`B-${n}`],
});

const validDraft: ProductDeliverableDraft = {
  stories: [story(1), story(2), story(3)],
  mvp: 'SMS reminders for every appointment, with one-tap cancel.',
  prioritizationRationale:
    'No-shows cost the most and reminders are cheap to build with the current PMS, so they go first.',
  outOfScope: ['Online payments'],
  risks: ['SMS cost'],
  questionsForStakeholder: ['Which clinics pilot first?'],
};

const savedAt = (iso = new Date().toISOString()) => ({ savedAt: iso });

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function titleInputs() {
  return screen.getAllByLabelText('Title') as HTMLInputElement[];
}

describe('CandidateDeliverableView', () => {
  it('starts only after confirming and then shows the case and the editor', async () => {
    const fetch = mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: candidateDeliverable() },
      { method: 'POST', path: `${PATH}/start`, status: 200, body: inProgressDeliverable() },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    expect(await screen.findByText(/60-minute timer starts when you press/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Start the case/ }));
    const dialog = screen.getByRole('dialog', { name: 'Start now?' });
    expect(callsTo(fetch, 'POST', `${PATH}/start`)).toBe(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start now' }));

    expect(await screen.findByRole('timer', { name: 'Time left' })).toBeTruthy();
    const caseColumn = screen.getByRole('complementary', { name: 'The case' });
    expect(within(caseColumn).getByText('Marta Ruiz')).toBeTruthy();
    expect(within(caseColumn).getByText('B-8')).toBeTruthy();
    expect(within(caseColumn).getByText('Prioritization')).toBeTruthy();
    // El candidato nunca ve los puntos clave esperados ni los descriptores.
    expect(screen.queryByText(/Reminders attack no-shows/)).toBeNull();
    expect(screen.queryByText('Data-driven and explicit')).toBeNull();
  });

  it('adds stories and reorders them by keyboard (buttons and Alt+arrows)', async () => {
    mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressDeliverable() },
      { method: 'PUT', path: `${PATH}/draft`, status: 200, body: savedAt() },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    await screen.findByRole('timer', { name: 'Time left' });

    fireEvent.change(titleInputs()[0] as HTMLInputElement, { target: { value: 'Alpha' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Add story' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add story' }));
    expect(titleInputs()).toHaveLength(3);
    fireEvent.change(titleInputs()[1] as HTMLInputElement, { target: { value: 'Beta' } });
    fireEvent.change(titleInputs()[2] as HTMLInputElement, { target: { value: 'Gamma' } });

    // El primero no puede subir; bajarlo lo pone en segundo lugar.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move up: Alpha' }).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move down: Alpha' }));
    expect(titleInputs().map((i) => i.value)).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(screen.getByText('Alpha moved to position 2 of 3.')).toBeTruthy();

    // Alt+↑ en el asa de Gamma la sube.
    fireEvent.keyDown(screen.getByRole('img', { name: /Drag to reorder Gamma/ }), {
      key: 'ArrowUp',
      altKey: true,
    });
    expect(titleInputs().map((i) => i.value)).toEqual(['Beta', 'Gamma', 'Alpha']);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Gamma' }));
    expect(titleInputs().map((i) => i.value)).toEqual(['Beta', 'Alpha']);
  });

  it('autosaves 1.5 s after the last change and shows the save time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressDeliverable() },
      {
        method: 'PUT',
        path: `${PATH}/draft`,
        status: 200,
        body: savedAt('2026-12-03T10:15:42.000Z'),
      },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    const mvp = await screen.findByLabelText('MVP');
    fireEvent.change(mvp, { target: { value: 'S' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    fireEvent.change(mvp, { target: { value: 'SMS reminders' } });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_400);
    });
    // Se reinició la espera con la segunda edición: todavía nada.
    expect(callsTo(fetch, 'PUT', `${PATH}/draft`)).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(callsTo(fetch, 'PUT', `${PATH}/draft`)).toBe(1);
    const call = fetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(call?.[1]?.body)).mvp).toBe('SMS reminders');
    expect(await screen.findByText(/^Saved \d{2}:\d{2}:\d{2}/)).toBeTruthy();
    // La copia local quedó escrita por entrevista.
    expect(localStorage.getItem(backupKey(INTERVIEW_ID))).toContain('SMS reminders');
  });

  it('switches to a read-only "time\'s up" state on 409', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressDeliverable() },
      {
        method: 'PUT',
        path: `${PATH}/draft`,
        status: 409,
        body: { error: 'conflict', message: 'deadline passed' },
      },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    const mvp = await screen.findByLabelText('MVP');
    fireEvent.change(mvp, { target: { value: 'late edit' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(await screen.findByText("Time's up.")).toBeTruthy();
    expect(screen.getByLabelText('MVP').matches(':disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    expect(screen.getByText('Read only')).toBeTruthy();
  });

  it('restores the local backup when it is newer than the server draft', async () => {
    localStorage.setItem(
      backupKey(INTERVIEW_ID),
      JSON.stringify({
        editedAt: new Date().toISOString(),
        draft: { ...validDraft, mvp: 'Typed while offline' },
      }),
    );
    mockFetch([
      interview,
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgressDeliverable({
          draft: { mvp: 'Old server version' },
          savedAt: new Date(Date.now() - 600_000).toISOString(),
        }),
      },
      { method: 'PUT', path: `${PATH}/draft`, status: 200, body: savedAt() },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    expect(await screen.findByText(/We restored changes from this device/)).toBeTruthy();
    expect((screen.getByLabelText('MVP') as HTMLTextAreaElement).value).toBe('Typed while offline');
  });

  it('ignores an older local backup', async () => {
    localStorage.setItem(
      backupKey(INTERVIEW_ID),
      JSON.stringify({ editedAt: '2020-01-01T00:00:00.000Z', draft: { mvp: 'Stale copy' } }),
    );
    mockFetch([
      interview,
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgressDeliverable({
          draft: { mvp: 'Server is newer' },
          savedAt: new Date().toISOString(),
        }),
      },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    const mvp = (await screen.findByLabelText('MVP')) as HTMLTextAreaElement;
    expect(mvp.value).toBe('Server is newer');
    expect(screen.queryByText(/We restored changes/)).toBeNull();
  });

  it('validates against the contract before submitting', async () => {
    const fetch = mockFetch([
      interview,
      { method: 'GET', path: PATH, status: 200, body: inProgressDeliverable() },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    await screen.findByRole('timer', { name: 'Time left' });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText(/things to fix before submitting/)).toBeTruthy();
    expect(within(summary).getByRole('link', { name: 'User stories' }).getAttribute('href')).toBe(
      '#stories-title',
    );
    expect(screen.getByText('Write at least 3 stories.')).toBeTruthy();
    const mvp = screen.getByLabelText('MVP');
    expect(mvp.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(0);
  });

  it('submits a valid deliverable after confirming and shows the summary', async () => {
    const fetch = mockFetch([
      interview,
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgressDeliverable({ draft: validDraft, savedAt: new Date().toISOString() }),
      },
      {
        method: 'POST',
        path: `${PATH}/submit`,
        status: 200,
        body: inProgressDeliverable({
          status: 'SUBMITTED',
          draft: validDraft,
          submittedAt: new Date().toISOString(),
        }),
      },
    ]);
    localStorage.setItem(
      backupKey(INTERVIEW_ID),
      JSON.stringify({ editedAt: '2020-01-01T00:00:00.000Z', draft: {} }),
    );
    renderWithIntl(<CandidateDeliverableView />);
    await screen.findByRole('timer', { name: 'Time left' });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const dialog = screen.getByRole('dialog', { name: 'Submit now?' });
    expect(within(dialog).getByText(/3 stories/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText('Case submitted.')).toBeTruthy();
    await waitFor(() => {
      expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(1);
    });
    const call = fetch.mock.calls.find(([input]) => input === `/api/v1${PATH}/submit`);
    expect(JSON.parse(String(call?.[1]?.body)).stories[0].title).toBe('Reminder story 1');
    expect(screen.getByText('Reminder story 2')).toBeTruthy();
    expect(localStorage.getItem(backupKey(INTERVIEW_ID))).toBeNull();
  });
});
