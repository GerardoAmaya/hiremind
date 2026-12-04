// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import {
  technicalRoundDetailSchema,
  type SessionResponse,
  type TechnicalRoundDetail,
} from '@hiremind/shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import { UUID } from '@/test/challenge-fixtures';
import { HOSTILE, INTERVIEW, ORG } from '@/test/defense-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { TechnicalSection } from './technical-section';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const PATH = `/orgs/${ORG}/interviews/${INTERVIEW}/technical`;
const session: SessionResponse = {
  user: { id: UUID(1), email: 'r@acme.test', name: 'Rita', locale: 'en' },
  organization: { id: ORG, name: 'Acme', slug: 'acme' },
  role: 'RECRUITER',
};

function detail(extra: Partial<TechnicalRoundDetail> = {}): TechnicalRoundDetail {
  return technicalRoundDetailSchema.parse({
    roundId: UUID(400),
    status: 'EVALUATED',
    startedAt: '2026-12-04T10:00:00.000Z',
    endedAt: '2026-12-04T10:24:00.000Z',
    durationMs: 1_440_000,
    persona: { name: 'Diego', role: 'DEFENSE', avatarUrl: null },
    language: 'en',
    sessions: [
      {
        id: UUID(401),
        endReason: 'completed',
        durationMs: 1_440_000,
        latencyP50Ms: 600,
        latencyP95Ms: 900,
      },
    ],
    hasRecording: false,
    transcript: [
      { index: 0, speaker: 'interviewer', text: 'First question.', startMs: 0, endMs: 3000 },
      {
        index: 1,
        speaker: 'candidate',
        text: 'I would use an idempotency key.',
        startMs: 65_000,
        endMs: 70_000,
      },
    ],
    questions: [
      { id: 't2', order: 2, text: 'How do you scale reads?', expectedPoints: null },
      {
        id: 't1',
        order: 1,
        text: `Design idempotent payments ${HOSTILE}`,
        expectedPoints: 'Idempotency keys',
      },
    ],
    score: 50,
    evaluation: {
      result: {
        questions: [
          {
            questionId: 't1',
            asked: true,
            followUpAsked: true,
            honestUnknown: false,
            score: 3,
            rationale: 'Solid answer with keys and retries.',
            coverage: 'Covered idempotency keys; missed retention.',
            evidence: [{ segmentIndex: 1, quote: 'idempotency key', startMs: 65_000 }],
          },
          {
            questionId: 't2',
            asked: false,
            followUpAsked: false,
            honestUnknown: false,
            score: null,
            rationale: 'Not reached before the time limit.',
            coverage: '',
            evidence: [],
          },
        ],
        strengths: ['Clear reasoning'],
        concerns: [],
        summary: 'Good fundamentals.',
        recommendation: 'yes',
      },
      provider: 'fixture',
      model: 'fixture',
      promptRef: 'technical-eval@1',
      discardedEvidence: 1,
      createdAt: '2026-12-04T10:25:00.000Z',
    },
    ...extra,
  });
}

function renderSection() {
  renderWithIntl(
    <SessionProvider value={session}>
      <TechnicalSection interviewId={INTERVIEW} candidateName="Ada" />
    </SessionProvider>,
  );
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TechnicalSection', () => {
  it('shows each fixed question in order with its 0-4 score, rationale and cited evidence', async () => {
    mockFetch([{ method: 'GET', path: PATH, status: 200, body: detail() }]);
    renderSection();
    const list = await screen.findByRole('list', { name: 'Per-question evaluation' });
    const cards = within(list).getAllByRole('article');
    expect(cards).toHaveLength(2);
    const first = cards[0] as HTMLElement;
    // Texto hostil: se ve tal cual, nunca como HTML.
    expect(first.textContent).toContain(HOSTILE);
    expect(document.querySelector('script')).toBeNull();
    expect(within(first).getByText('3 / 4')).toBeTruthy();
    expect(within(first).getByText('Followed up')).toBeTruthy();
    expect(within(first).getByText('Covered idempotency keys; missed retention.')).toBeTruthy();
    expect(within(first).getByRole('button', { name: /idempotency key/ })).toBeTruthy();
    const second = cards[1] as HTMLElement;
    expect(within(second).getByText('Not asked')).toBeTruthy();
    expect(within(second).getByText('No evidence')).toBeTruthy();
    expect(screen.getByText(/technical-eval@1/)).toBeTruthy();
  });

  it('tells the recruiter when the candidate has not started yet', async () => {
    mockFetch([
      { method: 'GET', path: PATH, status: 404, body: { error: 'not_found', message: 'x' } },
    ]);
    renderSection();
    expect(await screen.findByText(/Ada hasn’t started the technical interview yet/)).toBeTruthy();
  });

  it('shows the evaluation progress while the round is being scored', async () => {
    mockFetch([
      {
        method: 'GET',
        path: PATH,
        status: 200,
        body: detail({ status: 'EVALUATING', evaluation: null, score: null }),
      },
    ]);
    renderSection();
    expect(await screen.findByText(/Scoring each answer against its expected points/)).toBeTruthy();
    expect(screen.getByText('How do you scale reads?')).toBeTruthy();
  });
});
