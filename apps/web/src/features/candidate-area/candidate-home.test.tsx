// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CandidateHome as CandidateHomeData } from '@/lib/api/candidate';
import { candidateHomeSchema } from '@/lib/api/candidate';
import { renderWithIntl } from '@/test/render';
import { CandidateHome } from './candidate-home';

function home(extra: Record<string, unknown> = {}): CandidateHomeData {
  // Pasa por el esquema real para probar también la tolerancia del campo `challenge`.
  return candidateHomeSchema.parse({
    interviewId: '00000000-0000-4000-8000-000000000001',
    status: 'CHALLENGE',
    candidateName: 'Ada',
    organizationName: 'Acme',
    jobTitle: 'Product owner',
    language: 'en',
    challengeMinutes: 60,
    behavioralPersona: { name: 'Lucía', avatarUrl: null },
    consentRequired: false,
    linkExpiresAt: '2026-12-10T10:00:00.000Z',
    ...extra,
  });
}

function renderHome(interview: CandidateHomeData) {
  renderWithIntl(<CandidateHome interview={interview} titleSlot={(text) => <h1>{text}</h1>} />);
  return screen.getByRole('link', { name: 'Go to the challenge' }).getAttribute('href');
}

afterEach(cleanup);

describe('CandidateHome · challenge routing', () => {
  it('sends DELIVERABLE challenges to the deliverable editor', () => {
    expect(
      renderHome(home({ challenge: { challengeType: 'DELIVERABLE', template: 'PRODUCT' } })),
    ).toBe('/i/deliverable');
    expect(screen.getByText(/prioritize the backlog and write user stories/)).toBeTruthy();
  });

  it('recognizes the PRODUCT template even without the type', () => {
    expect(renderHome(home({ challenge: { template: 'PRODUCT' } }))).toBe('/i/deliverable');
  });

  it('keeps QA on the code challenge with QA copy', () => {
    expect(renderHome(home({ challenge: { challengeType: 'CODE', template: 'QA' } }))).toBe(
      '/i/challenge',
    );
    expect(screen.getByText(/find them with automated tests/)).toBeTruthy();
  });

  it('sends CASE challenges (accounting and audit) to the Excel case page', () => {
    expect(renderHome(home({ challenge: { challengeType: 'CASE', template: 'ACCOUNTING' } }))).toBe(
      '/i/case',
    );
    cleanup();
    expect(renderHome(home({ challenge: { template: 'AUDIT' } }))).toBe('/i/case');
  });

  it('sends the HR deliverable to the deliverable editor', () => {
    expect(renderHome(home({ challenge: { challengeType: 'DELIVERABLE', template: 'HR' } }))).toBe(
      '/i/deliverable',
    );
  });

  it('falls back to the code challenge when the hint is missing or unknown', () => {
    expect(renderHome(home())).toBe('/i/challenge');
    cleanup();
    expect(renderHome(home({ challenge: { challengeType: 'SOMETHING', template: 42 } }))).toBe(
      '/i/challenge',
    );
  });
});

describe('CandidateHome · challenge ready to start', () => {
  // Conductual terminada y entrevista aún en BEHAVIORAL: el reto se empieza en su propia página.
  const done = { status: 'BEHAVIORAL', behavioral: { status: 'EVALUATED', reconnectsLeft: 0 } };

  it('offers the challenge link when the challenge is READY', () => {
    const href = renderHome(
      home({
        ...done,
        challenge: { status: 'READY', challengeType: 'CASE', template: 'ACCOUNTING' },
      }),
    );
    expect(href).toBe('/i/case');
    expect(screen.getByText('Available')).toBeTruthy();
  });

  it('keeps the challenge row locked while the challenge is not published yet', () => {
    renderWithIntl(
      <CandidateHome
        interview={home({ ...done, challenge: { status: 'LOCKED', challengeType: 'CASE' } })}
        titleSlot={(text) => <h1>{text}</h1>}
      />,
    );
    expect(screen.queryByRole('link', { name: 'Go to the challenge' })).toBeNull();
  });
});
