import { describe, expect, it } from 'vitest';
import {
  challengeTemplateKeySchema,
  runnerRequestSchema,
  runnerResultSchema,
} from './challenge.js';
import {
  codeReviewOutputSchema,
  GRADE_WEIGHTS,
  gradeEventsQuerySchema,
  gradeSubmissionJobSchema,
  hrGradeOutputSchema,
  levelToScore,
  overallGradeScore,
  qaBugScore,
  reviewDimensionKeySchema,
} from './grading.js';
import { repoFilePathSchema, staticSignalsSchema } from './grading-signals.js';

const UUID = '0190f0a0-0000-7000-8000-000000000001';
const SHA = 'a'.repeat(40);

describe('GRADE_WEIGHTS', () => {
  it('sums 100 for every template', () => {
    for (const template of challengeTemplateKeySchema.options) {
      const total = Object.values(GRADE_WEIGHTS[template]).reduce((a, b) => a + b, 0);
      expect(total, template).toBe(100);
    }
  });
});

describe('overallGradeScore', () => {
  it('is the weighted average of the parts', () => {
    expect(
      overallGradeScore([
        { weight: 60, score: 100 },
        { weight: 25, score: 40 },
        { weight: 15, score: 80 },
      ]),
    ).toBe(82);
  });

  it('renormalizes over the available parts when one failed (partial grade)', () => {
    expect(
      overallGradeScore([
        { weight: 60, score: 50 },
        { weight: 25, score: null },
        { weight: 15, score: 100 },
      ]),
    ).toBe(60);
  });

  it('is null without any scored part', () => {
    expect(overallGradeScore([{ weight: 100, score: null }])).toBeNull();
    expect(overallGradeScore([])).toBeNull();
  });
});

describe('levelToScore', () => {
  it('maps 1..4 to 0..100', () => {
    expect([1, 2, 3, 4].map(levelToScore)).toEqual([0, 33.3, 66.7, 100]);
  });
});

describe('qaBugScore', () => {
  const bugs = [
    { severity: 'HIGH' as const, caught: true },
    { severity: 'MEDIUM' as const, caught: true },
    { severity: 'MEDIUM' as const, caught: false },
    { severity: 'LOW' as const, caught: true },
  ];

  it('weights caught bugs by severity', () => {
    expect(qaBugScore(bugs, 0)).toEqual({
      caughtWeight: 6,
      totalWeight: 8,
      penalty: 0,
      score: 75,
    });
  });

  it('subtracts false positives', () => {
    expect(qaBugScore(bugs, 2).score).toBe(50);
  });

  it('caps the penalty at half of the total and never goes below 0', () => {
    expect(qaBugScore(bugs, 100).penalty).toBe(4);
    expect(qaBugScore([{ severity: 'LOW', caught: false }], 3).score).toBe(0);
  });

  it('is 0 without bugs', () => {
    expect(qaBugScore([], 0).score).toBe(0);
  });
});

describe('runner GRADE contract', () => {
  it('accepts baseSha and referenceAppUrl (additive)', () => {
    const request = runnerRequestSchema.strict().parse({
      runId: UUID,
      challengeId: UUID,
      purpose: 'GRADE',
      template: 'QA',
      workspace: { kind: 'repo', fullName: 'org/ch-x', sha: SHA },
      hiddenTestsUrl: 'https://r2.example/tests',
      callbackUrl: 'https://api.example/internal/v1/runner/runs/x/result',
      baseSha: 'b'.repeat(40),
      referenceAppUrl: 'https://r2.example/ref',
      variants: [{ key: 'BUG-1', replacements: [{ path: 'src/a.ts', find: 'a', replace: 'b' }] }],
    });
    expect(request.baseSha).toBe('b'.repeat(40));
  });

  it('accepts staticSignals in the result', () => {
    const result = runnerResultSchema.parse({
      runId: UUID,
      outcome: 'completed',
      tests: [],
      durationMs: 1,
      logTail: '',
      staticSignals: {
        typescript: {
          status: 'ok',
          errors: 1,
          diagnostics: [{ path: 'src/a.ts', line: 3, code: 'TS2322', message: 'x' }],
        },
        secrets: {
          status: 'ok',
          total: 1,
          hits: [{ path: '.env', line: 1, rule: 'aws-access-key' }],
        },
        commits: {
          status: 'ok',
          total: 1,
          items: [
            {
              sha: SHA,
              subject: 'feat: add orders',
              bodyLength: 0,
              additions: 10,
              deletions: 2,
              filesChanged: 3,
              authoredAt: '2026-12-01T10:00:00-06:00',
              committedAt: '2026-12-01T10:00:00Z',
            },
          ],
        },
      },
    });
    expect(result.staticSignals?.secrets?.hits[0]?.rule).toBe('aws-access-key');
  });

  it('never keeps extra fields: unknown keys are stripped inside and rejected at the root', () => {
    const parsed = staticSignalsSchema.parse({
      secrets: {
        status: 'ok',
        total: 1,
        hits: [{ path: '.env', line: 1, rule: 'r', value: 'AKIA' }],
      },
    });
    expect(JSON.stringify(parsed)).not.toContain('AKIA');
    expect(staticSignalsSchema.safeParse({ secretValues: ['AKIA'] }).success).toBe(false);
  });

  it('rejects traversal paths', () => {
    expect(repoFilePathSchema.safeParse('../etc/passwd').success).toBe(false);
    expect(repoFilePathSchema.safeParse('/etc/passwd').success).toBe(false);
    expect(repoFilePathSchema.safeParse('src/a b.ts').success).toBe(true);
  });
});

describe('AI output schemas', () => {
  const dimensions = reviewDimensionKeySchema.options.map((key) => ({
    key,
    level: 3,
    rationale: 'ok',
    evidence: [],
  }));

  it('requires each review dimension exactly once', () => {
    expect(
      codeReviewOutputSchema.safeParse({ summary: 'A fine solution.', dimensions, comments: [] })
        .success,
    ).toBe(true);
    const duplicated = [...dimensions.slice(0, -1), { ...dimensions[0] }];
    expect(
      codeReviewOutputSchema.safeParse({
        summary: 'A fine solution.',
        dimensions: duplicated,
        comments: [],
      }).success,
    ).toBe(false);
  });

  it('parses an HR grade with flags', () => {
    const parsed = hrGradeOutputSchema.safeParse({
      summary: 'Solid assessment overall.',
      criteria: [{ key: 'R-1', level: 4, justification: 'Clear and specific.', quotes: ['abc'] }],
      insights: [{ index: 0, covered: true, quote: 'abc' }],
      traps: [{ index: 1, detected: false }],
      flags: [
        { kind: 'BIAS', title: 'Age', explanation: 'Mentions age as a filter.', quote: 'young' },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('job and query schemas', () => {
  it('validates the grade job strictly', () => {
    expect(
      gradeSubmissionJobSchema.safeParse({ organizationId: UUID, gradeId: UUID, attempt: 1 })
        .success,
    ).toBe(true);
    expect(
      gradeSubmissionJobSchema.safeParse({ organizationId: UUID, gradeId: UUID, attempt: 1, x: 1 })
        .success,
    ).toBe(false);
  });

  it('coerces the events cursor', () => {
    expect(gradeEventsQuerySchema.parse({ after: '12' })).toEqual({ after: 12 });
    expect(gradeEventsQuerySchema.safeParse({ after: '-1' }).success).toBe(false);
    expect(gradeEventsQuerySchema.safeParse({ other: '1' }).success).toBe(false);
  });
});
