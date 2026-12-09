import {
  behavioralRoundDetailSchema,
  type BehavioralEvaluation,
  type BehavioralRoundDetail,
  type TranscriptSegment,
} from '@hiremind/shared';
import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { createBehavioralApi, ticketErrorKind } from '../api/behavioral';
import { ApiError } from '../api/errors';
import { behavioralAction, behavioralSummaryOf, canEnterRoom } from '../candidate/rounds';
import {
  canReevaluate,
  competencyAverage,
  competencyMeter,
  displayScore,
  formatDuration,
  isSignedUrlFresh,
  nextPollDelay,
  recommendationTone,
  scoreTone,
  shouldPoll,
  starParts,
} from './detail';
import { activeSegmentIndex, seekSecondsForSegment, sortSegments } from './transcript-sync';

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function json(status: number, body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

const evaluation: BehavioralEvaluation = {
  competencies: [
    {
      key: 'communication',
      score: 4,
      rationale: 'Clara',
      evidence: [{ segmentIndex: 1, quote: 'lideré la migración' }],
    },
    { key: 'ownership', score: 5, rationale: 'Asume', evidence: [] },
    { key: 'collaboration', score: 3, rationale: 'Bien', evidence: [] },
    { key: 'problem_solving', score: null, rationale: 'Sin evidencia', evidence: [] },
    { key: 'adaptability', score: 3, rationale: 'Ok', evidence: [] },
  ],
  stories: [
    {
      question: '¿Un conflicto?',
      situation: 'Migración',
      task: 'Liderar',
      action: '',
      result: 'Salió',
      completeness: 0.75,
      evidence: [],
    },
  ],
  strengths: ['Claridad'],
  concerns: [],
  summary: 'Buen perfil',
  recommendation: 'yes',
};

const detail: BehavioralRoundDetail = {
  roundId: UUID(1),
  status: 'EVALUATED',
  startedAt: '2026-12-03T10:00:00.000Z',
  endedAt: '2026-12-03T10:14:00.000Z',
  durationMs: 840_000,
  persona: { name: 'Lucía', role: 'BEHAVIORAL', avatarUrl: null },
  language: 'es',
  sessions: [
    {
      id: UUID(2),
      endReason: 'completed',
      durationMs: 840_000,
      latencyP50Ms: 720,
      latencyP95Ms: 1300,
    },
  ],
  hasRecording: true,
  transcript: [
    { index: 0, speaker: 'interviewer', text: 'Hola', startMs: 0, endMs: 3000 },
    { index: 1, speaker: 'candidate', text: 'Yo lideré la migración', startMs: 4000, endMs: 9000 },
  ],
  score: null,
  evaluation: {
    result: evaluation,
    model: 'claude',
    promptRef: 'behavioral-eval@1',
    discardedEvidence: 1,
    createdAt: '2026-12-03T10:20:00.000Z',
  },
};

describe('behavioral API client', () => {
  it('requests the ticket with POST and validates the response', async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
      json(200, {
        ticket: 'x'.repeat(64),
        expiresAt: '2026-12-03T10:01:00.000Z',
        language: 'es',
        persona: { name: 'Lucía', role: 'BEHAVIORAL', avatarUrl: null },
        maxSeconds: 1200,
        elapsedSeconds: 0,
      }),
    );
    const api = createBehavioralApi(createApiClient({ fetch }));
    const ticket = await api.ticket();
    expect(ticket.maxSeconds).toBe(1200);
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/candidate/rounds/behavioral/ticket');
    expect(fetch.mock.calls[0]?.[1].method).toBe('POST');
  });

  it('rejects a ticket response that breaks the contract', async () => {
    const api = createBehavioralApi(
      createApiClient({ fetch: () => json(200, { ticket: 'short' }) }),
    );
    await expect(api.ticket()).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('builds encoded recruiter paths', async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
      json(200, detail),
    );
    const api = createBehavioralApi(createApiClient({ fetch }));
    await api.detail('org/1', UUID(9));
    expect(fetch.mock.calls[0]?.[0]).toBe(`/api/v1/orgs/org%2F1/interviews/${UUID(9)}/behavioral`);
  });

  it.each([
    [new ApiError('conflict', 409, ''), 'conflict'],
    [new ApiError('quota_exceeded', 429, ''), 'quota'],
    [new ApiError('rate_limited', 429, ''), 'rate_limited'],
    [new ApiError('unauthorized', 401, ''), 'session'],
    [new ApiError('network', 0, ''), 'network'],
    [new ApiError('internal', 500, ''), 'generic'],
    [new Error('x'), 'generic'],
  ])('maps ticket error %# to %s', (error, kind) => {
    expect(ticketErrorKind(error)).toBe(kind);
  });

  it('maps a real 409 and 429 response body to the right kind', async () => {
    const conflict = createBehavioralApi(
      createApiClient({ fetch: () => json(409, { error: 'conflict', message: 'no' }) }),
    );
    await conflict.ticket().catch((e: unknown) => {
      expect(ticketErrorKind(e)).toBe('conflict');
    });
    const quota = createBehavioralApi(
      createApiClient({ fetch: () => json(429, { error: 'quota_exceeded', message: 'no' }) }),
    );
    await quota.ticket().catch((e: unknown) => {
      expect(ticketErrorKind(e)).toBe('quota');
    });
    expect.assertions(2);
  });
});

describe('candidate rounds', () => {
  const base = {
    interviewId: UUID(1),
    candidateName: 'Ada',
    organizationName: 'Acme',
    jobTitle: 'Backend',
    language: 'es' as const,
    challengeMinutes: 60,
    evaluationMode: 'CHALLENGE' as const,
    behavioralPersona: { name: 'Lucía', avatarUrl: null },
    consentRequired: false,
    linkExpiresAt: '2026-12-10T10:00:00.000Z',
  };

  it('uses the summary from the API when present', () => {
    expect(
      behavioralSummaryOf({
        ...base,
        status: 'BEHAVIORAL',
        behavioral: { status: 'IN_PROGRESS', reconnectsLeft: 1 },
      }),
    ).toEqual({ status: 'IN_PROGRESS', reconnectsLeft: 1 });
  });

  it('derives it when unambiguous and asks to refetch during BEHAVIORAL', () => {
    expect(behavioralSummaryOf({ ...base, status: 'CONSENTED' })?.status).toBe('PENDING');
    expect(behavioralSummaryOf({ ...base, status: 'CHALLENGE' })?.status).toBe('COMPLETED');
    expect(behavioralSummaryOf({ ...base, status: 'BEHAVIORAL' })).toBeNull();
  });

  it('maps the round state to the home action', () => {
    expect(behavioralAction({ status: 'PENDING', reconnectsLeft: 2 })).toBe('start');
    expect(behavioralAction({ status: 'IN_PROGRESS', reconnectsLeft: 1 })).toBe('reconnect');
    expect(behavioralAction({ status: 'IN_PROGRESS', reconnectsLeft: 0 })).toBe('contact');
    expect(behavioralAction({ status: 'EVALUATING', reconnectsLeft: 0 })).toBe('done');
    expect(canEnterRoom({ status: 'IN_PROGRESS', reconnectsLeft: 0 })).toBe(false);
    expect(canEnterRoom({ status: 'PENDING', reconnectsLeft: 2 })).toBe(true);
  });
});

describe('recruiter detail', () => {
  it('parses a detail payload with the shared schema', () => {
    expect(behavioralRoundDetailSchema.parse(detail)).toEqual(detail);
  });

  it('falls back to the shared score formula when the API score is missing', () => {
    expect(displayScore(detail)).toBe(75);
    expect(displayScore({ ...detail, score: 81.6 })).toBe(82);
    expect(displayScore({ ...detail, evaluation: null })).toBeNull();
  });

  it('maps score, recommendation and competency bars', () => {
    expect(scoreTone(null)).toBe('muted');
    expect(scoreTone(80)).toBe('pass');
    expect(scoreTone(50)).toBe('amber');
    expect(scoreTone(20)).toBe('fail');
    expect(recommendationTone('strong_yes')).toBe('pass');
    expect(recommendationTone('mixed')).toBe('amber');
    expect(recommendationTone('no')).toBe('fail');
    expect(competencyMeter(4)).toBe(0.8);
    expect(competencyMeter(null)).toBeNull();
  });

  it('averages the scored competencies on the 1-5 scale', () => {
    const withScores = (scores: (number | null)[]) =>
      ({
        result: { competencies: scores.map((score) => ({ score })) },
      }) as unknown as Parameters<typeof competencyAverage>[0];
    // 2, 3, 3 y 2 con una sin evidencia: 2.5 de 5 (el puntaje 0-100 lo muestra como 38).
    expect(competencyAverage(withScores([2, 3, null, 3, 2]))).toEqual({
      average: 2.5,
      scored: 4,
      total: 5,
    });
    expect(competencyAverage(withScores([null, null]))).toBeNull();
    expect(competencyAverage(null)).toBeNull();
  });

  it('marks which STAR parts have content', () => {
    const story = evaluation.stories[0];
    if (!story) throw new Error('fixture');
    expect(starParts(story).map((p) => p.present)).toEqual([true, true, false, true]);
  });

  it('polls only while the round is moving, with a capped backoff', () => {
    expect(shouldPoll('IN_PROGRESS')).toBe(true);
    expect(shouldPoll('COMPLETED')).toBe(true);
    expect(shouldPoll('EVALUATING')).toBe(true);
    expect(shouldPoll('EVALUATED')).toBe(false);
    expect(shouldPoll('FAILED')).toBe(false);
    expect(nextPollDelay(0, 'EVALUATING')).toBe(3000);
    expect(nextPollDelay(1, 'EVALUATING')).toBe(4800);
    expect(nextPollDelay(20, 'EVALUATING')).toBe(30_000);
    expect(nextPollDelay(0, 'IN_PROGRESS')).toBe(10_000);
  });

  it('lets only an OWNER re-evaluate failed or missing evaluations', () => {
    expect(canReevaluate('RECRUITER', { ...detail, status: 'FAILED' })).toBe(false);
    expect(canReevaluate('OWNER', { ...detail, status: 'FAILED' })).toBe(true);
    expect(canReevaluate('OWNER', detail)).toBe(false);
    expect(canReevaluate('OWNER', { ...detail, status: 'COMPLETED', evaluation: null })).toBe(true);
    expect(canReevaluate('OWNER', { ...detail, status: 'IN_PROGRESS', evaluation: null })).toBe(
      false,
    );
  });

  it('checks signed URL freshness with a safety margin', () => {
    const now = Date.parse('2026-12-03T10:00:00.000Z');
    expect(isSignedUrlFresh(null, now)).toBe(false);
    expect(
      isSignedUrlFresh({ url: 'https://r2.test/a', expiresAt: '2026-12-03T10:05:00.000Z' }, now),
    ).toBe(true);
    expect(
      isSignedUrlFresh({ url: 'https://r2.test/a', expiresAt: '2026-12-03T10:00:10.000Z' }, now),
    ).toBe(false);
  });

  it('formats durations', () => {
    expect(formatDuration(840_000)).toBe('14:00');
    expect(formatDuration(65_400)).toBe('1:05');
    expect(formatDuration(3_723_000)).toBe('1:02:03');
  });
});

describe('transcript sync', () => {
  const segments: TranscriptSegment[] = [
    { index: 0, speaker: 'interviewer', text: 'a', startMs: 0, endMs: 3000 },
    { index: 1, speaker: 'candidate', text: 'b', startMs: 4000, endMs: 9000 },
    { index: 2, speaker: 'interviewer', text: 'c', startMs: 9500, endMs: 12_000 },
  ];

  it('finds the segment playing at a time, holding the previous one in gaps', () => {
    expect(activeSegmentIndex(segments, 0)).toBe(0);
    expect(activeSegmentIndex(segments, 2999)).toBe(0);
    expect(activeSegmentIndex(segments, 3500)).toBe(0);
    expect(activeSegmentIndex(segments, 4000)).toBe(1);
    expect(activeSegmentIndex(segments, 50_000)).toBe(2);
    expect(activeSegmentIndex([], 100)).toBe(-1);
    expect(activeSegmentIndex(segments.slice(1), 1000)).toBe(-1);
  });

  it('seeks evidence to the start of its segment by index', () => {
    expect(seekSecondsForSegment(segments, 1)).toBe(4);
    expect(seekSecondsForSegment(segments, 99)).toBeNull();
  });

  it('sorts segments by start time', () => {
    const shuffled = [segments[2], segments[0], segments[1]].filter((s) => s !== undefined);
    expect(sortSegments(shuffled).map((s) => s.index)).toEqual([0, 1, 2]);
  });
});
