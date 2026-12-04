import {
  jobComparisonSchema,
  reportAdjustmentSchema,
  reportViewSchema,
  type JobComparison,
  type ReportAdjustment,
  type ReportView,
} from '@hiremind/shared';
import { JOB, ORG, UUID } from './challenge-fixtures';
import { INTERVIEW } from './grading-fixtures';

export { INTERVIEW, JOB, ORG, UUID };
export const REPORT_PATH = `/orgs/${ORG}/interviews/${INTERVIEW}/report`;
export const HOSTILE = '<img src=x onerror="window.__pwned=true"><script>window.__pwned=1</script>';

/** Comentario 1 del review de grading-fixtures (BOLA en orders.controller.ts:8). */
export const REVIEW_COMMENT_ID = UUID(901);

export function reportView(extra: Partial<ReportView> = {}): ReportView {
  return reportViewSchema.parse({
    id: UUID(700),
    interviewId: INTERVIEW,
    status: 'READY',
    version: 3,
    attempt: 1,
    language: 'en',
    template: 'API',
    candidate: { id: UUID(10), name: 'Ada Lovelace' },
    job: { id: JOB, title: 'Backend engineer', level: 'MID' },
    parts: [
      {
        key: 'behavioral',
        weight: 20,
        effectiveWeight: 20,
        computedScore: 80,
        score: 80,
        adjusted: false,
        status: 'ok',
        sources: ['behavioral'],
      },
      {
        key: 'tests',
        weight: 30,
        effectiveWeight: 30,
        computedScore: 74,
        score: 74,
        adjusted: false,
        status: 'ok',
        sources: ['tests', 'static'],
      },
      {
        key: 'review',
        weight: 25,
        effectiveWeight: 25,
        computedScore: 66.7,
        score: 66.7,
        adjusted: false,
        status: 'ok',
        sources: ['review'],
      },
      {
        key: 'defense',
        weight: 25,
        effectiveWeight: 25,
        computedScore: 70,
        score: 70,
        adjusted: false,
        status: 'ok',
        sources: ['defense'],
      },
    ],
    computedScore: 72.4,
    score: 72.4,
    renormalized: false,
    missingParts: [],
    allowedVerdicts: ['HIRE'],
    aiVerdict: 'HIRE',
    verdict: 'HIRE',
    verdictAdjusted: false,
    verdictClamped: false,
    needsHumanReview: false,
    reviewReasons: [],
    narrative: {
      justification:
        'Ada delivered two of three stories with clean tests.\n\nThe review found one access control gap that she explained well in the defense.',
      strengths: [
        {
          title: 'Explains trade-offs clearly',
          detail: 'Walked through why validation lives in the controller.',
          evidence: [
            {
              ref: { kind: 'defense_quote', segmentIndex: 1, quote: 'I skipped validation' },
              label: 'Defense · 01:05',
              excerpt: 'I skipped validation',
              startMs: 65_000,
            },
            {
              ref: { kind: 'test_criterion', storyKey: 'HU-1', criterionKey: 'AC-1' },
              label: 'HU-1 · AC-1 · List orders',
              excerpt: null,
              startMs: null,
            },
          ],
        },
      ],
      concerns: [
        {
          title: `Missing ownership check ${HOSTILE}`,
          detail: `Any user can read any order. ${HOSTILE}`,
          evidence: [
            {
              ref: { kind: 'review_comment', commentId: REVIEW_COMMENT_ID },
              label: 'BOLA: no ownership check',
              excerpt: null,
              startMs: null,
            },
            {
              ref: { kind: 'test_criterion', storyKey: 'HU-2', criterionKey: 'AC-1' },
              label: 'HU-2 · AC-1 · Get one order',
              excerpt: null,
              startMs: null,
            },
          ],
        },
      ],
    },
    narrativeError: null,
    promptRef: 'verdict@1',
    provider: 'anthropic',
    model: 'claude-test',
    aiCallIds: [],
    discardedEvidence: 1,
    candidateFeedback: { enabled: false, status: 'none', generatedAt: null, content: null },
    adjustments: 0,
    dataPurgedAt: null,
    generatedAt: '2026-12-03T12:00:00.000Z',
    updatedAt: '2026-12-03T12:00:00.000Z',
    ...extra,
  });
}

export function adjustment(extra: Partial<ReportAdjustment> = {}): ReportAdjustment {
  return reportAdjustmentSchema.parse({
    id: UUID(800),
    target: 'review',
    fromScore: 66.7,
    toScore: 75,
    fromVerdict: null,
    toVerdict: null,
    reason: 'The review missed that the repository already filters by tenant.',
    actor: { id: UUID(1), name: 'Rita Recruiter' },
    reportVersion: 4,
    createdAt: '2026-12-03T13:00:00.000Z',
    ...extra,
  });
}

export function comparison(): JobComparison {
  const item = (
    n: number,
    name: string,
    score: number | null,
    verdict: JobComparison['items'][number]['verdict'],
    review: number | null,
  ) => ({
    interviewId: UUID(1000 + n),
    candidateId: UUID(1100 + n),
    candidateName: name,
    interviewStatus: score === null ? 'CHALLENGE' : 'COMPLETED',
    reportStatus: score === null ? null : 'READY',
    score,
    verdict,
    needsHumanReview: false,
    parts: [
      { key: 'behavioral', score: score === null ? null : 70 },
      { key: 'tests', score },
      { key: 'review', score: review },
      { key: 'defense', score: null },
    ],
    updatedAt: '2026-12-03T12:00:00.000Z',
  });
  return jobComparisonSchema.parse({
    jobId: JOB,
    weights: { behavioral: 20, tests: 30, review: 25, defense: 25 },
    items: [
      item(1, 'Grace', 81.5, 'STRONG_HIRE', 60),
      item(2, 'Ada', 72.4, 'HIRE', 90),
      item(3, 'Linus', 40, 'STRONG_NO_HIRE', 30),
      item(4, 'Barbara', null, null, null),
    ],
  });
}
