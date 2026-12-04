// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { HrDeliverableDraft } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inProgressHr } from '@/test/case-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { CandidateDeliverableView } from './candidate-deliverable';

const PATH = '/candidate/deliverable';
const interview = {
  method: 'GET',
  path: '/candidate/interview',
  status: 200,
  body: {
    interviewId: '00000000-0000-4000-8000-000000000042',
    status: 'CHALLENGE',
    candidateName: 'Ada',
    organizationName: 'Acme',
    jobTitle: 'HR business partner',
    language: 'en',
    challengeMinutes: 60,
    behavioralPersona: { name: 'Lucía', avatarUrl: null },
    consentRequired: false,
    linkExpiresAt: '2026-12-10T10:00:00.000Z',
  },
};

const competency = (name: string, weight: number) => ({
  competency: name,
  observableIndicators: [`Shows ${name.toLowerCase()} with customers`],
  weight,
  questions: [`Tell me about a time you used ${name.toLowerCase()}.`],
});

const rationale =
  'Strong evidence in the profile that maps to the top competencies of the scorecard.';

// Borrador completo salvo los pesos: suman 85.
const draft: HrDeliverableDraft = {
  jobProfile: {
    mission: 'Keep the support team staffed with people who solve problems on the first contact.',
    responsibilities: [
      'Lead weekly hiring syncs',
      'Own the onboarding plan',
      'Report attrition monthly',
    ],
    requirements: ['Two years in support', 'Fluent Spanish'],
    niceToHave: [],
  },
  scorecard: [competency('Empathy', 40), competency('Ownership', 30), competency('Writing', 15)],
  candidateAssessment: [
    { profileRef: 'P-1', recommendation: 'ADVANCE', rationale },
    { profileRef: 'P-2', recommendation: 'HOLD', rationale },
    { profileRef: 'P-3', recommendation: 'REJECT', rationale },
  ],
  actionPlan: [
    { action: 'Schedule panel interviews', rationale: 'The manager needs a shortlist this week.' },
  ],
};

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CandidateDeliverableView · HR', () => {
  it('shows how far the weights are from 100, blocks submit, and splits them evenly', async () => {
    const fetch = mockFetch([
      interview,
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: inProgressHr({ hrDraft: draft, savedAt: new Date().toISOString() }),
      },
      {
        method: 'POST',
        path: `${PATH}/submit`,
        status: 200,
        body: inProgressHr({
          status: 'SUBMITTED',
          hrDraft: draft,
          submittedAt: new Date().toISOString(),
        }),
      },
      {
        method: 'PUT',
        path: `${PATH}/draft`,
        status: 200,
        body: { savedAt: new Date().toISOString() },
      },
    ]);
    renderWithIntl(<CandidateDeliverableView />);
    await screen.findByRole('timer', { name: 'Time left' });

    expect(screen.getByText('15 left')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText(/Weights must add up to 100 \(now 85\)/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(0);

    // Pasarse también se avisa.
    const weights = screen.getAllByLabelText<HTMLInputElement>('Weight');
    fireEvent.change(weights[2] as HTMLInputElement, { target: { value: '35' } });
    expect(screen.getByText('5 over')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Split evenly' }));
    expect(screen.getAllByLabelText<HTMLInputElement>('Weight').map((el) => el.value)).toEqual([
      '34',
      '33',
      '33',
    ]);
    expect(screen.getByText('Adds up to 100')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    await waitFor(() => {
      expect(callsTo(fetch, 'POST', `${PATH}/submit`)).toBe(1);
    });
    const call = fetch.mock.calls.find(([input]) => input === `/api/v1${PATH}/submit`);
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body.scorecard.map((row: { weight: number }) => row.weight)).toEqual([34, 33, 33]);
    expect(body.candidateAssessment).toHaveLength(3);
  });
});
