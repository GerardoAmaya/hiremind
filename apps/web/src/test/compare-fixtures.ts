import {
  jobCandidateComparisonSchema,
  type JobCandidateCompareItem,
  type JobCandidateComparison,
  type ReportPart,
} from '@hiremind/shared';
import { JOB, ORG, UUID } from './challenge-fixtures';
import { HOSTILE } from './report-fixtures';

export { HOSTILE, JOB, ORG, UUID };
export const COMPARE_PATH = `/orgs/${ORG}/jobs/${JOB}/compare`;

const WEIGHTS = { behavioral: 20, tests: 30, review: 25, defense: 25 } as const;

function parts(scores: Partial<Record<keyof typeof WEIGHTS, number | null>>): ReportPart[] {
  return (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).map((key) => {
    const score = scores[key] ?? null;
    return {
      key,
      weight: WEIGHTS[key],
      effectiveWeight: WEIGHTS[key],
      computedScore: score,
      score,
      adjusted: false,
      status: score === null ? 'missing' : 'ok',
      sources: [key],
    };
  });
}

export function compareItem(
  n: number,
  name: string,
  score: number | null,
  scores: Partial<Record<keyof typeof WEIGHTS, number | null>>,
  extra: Partial<JobCandidateCompareItem> = {},
): JobCandidateCompareItem {
  return {
    interviewId: UUID(800 + n),
    candidateId: UUID(850 + n),
    candidateName: name,
    interviewStatus: 'COMPLETED',
    decision: 'PENDING',
    decidedAt: null,
    score,
    computedScore: score,
    verdict: score === null ? null : score >= 70 ? 'HIRE' : 'NO_HIRE',
    verdictAdjusted: false,
    needsHumanReview: false,
    renormalized: false,
    parts: parts(scores),
    strengths: [
      {
        index: 0,
        title: `Clear trade-offs (${name})`,
        evidence: [
          {
            evidenceIndex: 0,
            evidence: {
              ref: { kind: 'defense_quote', segmentIndex: 1, quote: 'I skipped validation' },
              label: 'Defense · 01:05',
              excerpt: 'I skipped validation',
              startMs: 65_000,
            },
          },
        ],
      },
    ],
    concerns: [
      {
        index: 0,
        title: `Missing ownership check ${HOSTILE}`,
        evidence: [
          {
            evidenceIndex: 0,
            evidence: {
              ref: { kind: 'test_criterion', storyKey: 'HU-2', criterionKey: 'AC-1' },
              label: 'HU-2 · AC-1 · Get one order',
              excerpt: null,
              startMs: null,
            },
          },
        ],
      },
    ],
    strengthCount: 3,
    concernCount: 1,
    narrativeMissing: false,
    dataPurged: false,
    generatedAt: '2026-12-03T12:00:00.000Z',
    ...extra,
  };
}

/** Cinco candidatos ya ordenados por puntaje (como los devuelve la API). */
export function comparisonData(count = 5): JobCandidateComparison {
  const items = [
    compareItem(
      1,
      'Grace',
      84,
      { behavioral: 90, tests: 80, review: 85, defense: 82 },
      { decision: 'HIRED', decidedAt: '2026-12-02T15:00:00.000Z' },
    ),
    compareItem(
      2,
      'Ada',
      72.4,
      { behavioral: 80, tests: 74, review: 66.7, defense: 70 },
      { decision: 'ADVANCED', decidedAt: '2026-12-01T15:00:00.000Z' },
    ),
    compareItem(3, 'Linus', 61, { behavioral: 55, tests: 70, review: 60, defense: null }),
    compareItem(4, 'Barbara', 58, { behavioral: 60, tests: 50, review: 62, defense: 60 }),
    compareItem(
      5,
      'Ken',
      null,
      {},
      {
        narrativeMissing: true,
        strengths: [],
        concerns: [],
        strengthCount: 0,
        concernCount: 0,
      },
    ),
  ].slice(0, count);
  return jobCandidateComparisonSchema.parse({
    job: { id: JOB, title: 'Backend engineer', level: 'MID' },
    items,
  });
}

/** Vacante TECHNICAL_INTERVIEW: el informe solo trae conductual + entrevista técnica. */
export function technicalComparisonData(): JobCandidateComparison {
  const tiParts = (behavioral: number, technical: number): ReportPart[] =>
    (
      [
        ['behavioral', 40, behavioral],
        ['technical', 60, technical],
      ] as const
    ).map(([key, weight, score]) => ({
      key,
      weight,
      effectiveWeight: weight,
      computedScore: score,
      score,
      adjusted: false,
      status: 'ok' as const,
      sources: [key],
    }));
  const quote = {
    evidenceIndex: 0,
    evidence: {
      ref: { kind: 'technical_quote' as const, segmentIndex: 3, quote: 'I would add an index' },
      label: 'Technical · 02:10',
      excerpt: 'I would add an index',
      startMs: 130_000,
    },
  };
  const items = [
    compareItem(1, 'Grace', 86, {}, { parts: tiParts(80, 90) }),
    compareItem(2, 'Ada', 70, {}, { parts: tiParts(85, 60) }),
  ].map((item) => ({
    ...item,
    strengths: [{ index: 0, title: `Solid design (${item.candidateName})`, evidence: [quote] }],
  }));
  return jobCandidateComparisonSchema.parse({
    job: { id: JOB, title: 'Data engineer', level: 'SENIOR' },
    items,
  });
}
