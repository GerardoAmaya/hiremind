import { describe, expect, it } from 'vitest';
import { DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS } from './technical-interview-protocol.js';
import {
  allowedVerdicts,
  candidateFeedbackOutputSchema,
  clampVerdict,
  dataDeletionRequestSchema,
  gradeSlotScore,
  privacySettingsSchema,
  reportAdjustmentRequestSchema,
  reportEvidenceRefSchema,
  suggestedVerdict,
  VERDICT_SCORE_BANDS,
  verdictOutputSchema,
  verdictSchema,
  weightedReportScore,
  technicalReportWeights,
} from './report.js';

const parts = (b: number | null, t: number | null, r: number | null, d: number | null) => [
  { key: 'behavioral' as const, weight: 20, score: b },
  { key: 'tests' as const, weight: 30, score: t },
  { key: 'review' as const, weight: 25, score: r },
  { key: 'defense' as const, weight: 25, score: d },
];

describe('weighted report score (deterministic)', () => {
  it('uses the job weights (20/30/25/25 by default)', () => {
    const result = weightedReportScore(parts(80, 60, 70, 90));
    // 0.2*80 + 0.3*60 + 0.25*70 + 0.25*90 = 16 + 18 + 17.5 + 22.5 = 74
    expect(result).toMatchObject({ score: 74, renormalized: false, missing: [] });
    expect(result.effectiveWeights).toEqual({
      behavioral: 20,
      tests: 30,
      review: 25,
      defense: 25,
      technical: 0,
    });
  });

  it('scores a technical-interview job with behavioral + technical only (30/70 by default)', () => {
    const w = technicalReportWeights(DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS);
    const result = weightedReportScore([
      { key: 'behavioral', weight: w.behavioral, score: 60 },
      { key: 'technical', weight: w.technical, score: 80 },
    ]);
    // 0.3*60 + 0.7*80 = 18 + 56 = 74
    expect(result).toMatchObject({ score: 74, renormalized: false, missing: [] });
    expect(result.effectiveWeights).toMatchObject({ behavioral: 30, technical: 70, tests: 0 });
  });

  it('renormalizes a technical-interview report when the technical part is missing', () => {
    const result = weightedReportScore([
      { key: 'behavioral', weight: 30, score: 60 },
      { key: 'technical', weight: 70, score: null },
    ]);
    expect(result).toMatchObject({ score: 60, renormalized: true, missing: ['technical'] });
  });

  it('renormalizes over the available parts and flags the missing ones', () => {
    const result = weightedReportScore(parts(80, 60, 70, null));
    // (16 + 18 + 17.5) / 0.75 = 68.67
    expect(result.score).toBe(68.7);
    expect(result.renormalized).toBe(true);
    expect(result.missing).toEqual(['defense']);
    expect(result.effectiveWeights.defense).toBe(0);
    expect(result.effectiveWeights.tests).toBe(40);
  });

  it('ignores zero-weight parts and returns null without any score', () => {
    expect(weightedReportScore(parts(null, null, null, null)).score).toBeNull();
    const zero = [
      { key: 'behavioral' as const, weight: 0, score: null },
      { key: 'tests' as const, weight: 100, score: 50 },
    ];
    expect(weightedReportScore(zero)).toMatchObject({ score: 50, renormalized: false });
  });
});

describe('grade slot mapping per template', () => {
  it('API: tests = hidden tests + static (60/15), review = code review', () => {
    const grade = [
      { key: 'tests' as const, score: 100 },
      { key: 'static' as const, score: 50 },
      { key: 'review' as const, score: 70 },
    ];
    expect(gradeSlotScore('API', 'tests', grade)).toEqual({ score: 90, status: 'ok' });
    expect(gradeSlotScore('API', 'review', grade)).toEqual({ score: 70, status: 'ok' });
  });

  it('flags a slot as partial when a source failed, and missing when none scored', () => {
    const grade = [
      { key: 'rubric' as const, score: null },
      { key: 'insights' as const, score: 40 },
      { key: 'traps' as const, score: null },
    ];
    expect(gradeSlotScore('HR', 'tests', grade)).toEqual({ score: 40, status: 'partial' });
    expect(gradeSlotScore('HR', 'review', grade)).toEqual({ score: null, status: 'missing' });
  });
});

describe('verdict bands', () => {
  it('never allows STRONG_HIRE under 75 nor STRONG_NO_HIRE at 45 or more', () => {
    for (let score = 0; score <= 100; score += 0.5) {
      const allowed = allowedVerdicts(score);
      expect(allowed.length).toBeGreaterThan(0);
      if (score < 75) expect(allowed).not.toContain('STRONG_HIRE');
      if (score >= 45) expect(allowed).not.toContain('STRONG_NO_HIRE');
      if (score < 60) expect(allowed).not.toContain('HIRE');
      if (score >= 70) expect(allowed).not.toContain('NO_HIRE');
      // La banda sugerida siempre está permitida.
      expect(allowed).toContain(suggestedVerdict(score));
    }
    expect(allowedVerdicts(100)).toEqual(['STRONG_HIRE', 'HIRE']);
    expect(VERDICT_SCORE_BANDS.STRONG_HIRE.min).toBeGreaterThanOrEqual(70);
  });

  it('clamps an out-of-band verdict to the nearest allowed band', () => {
    expect(clampVerdict('STRONG_HIRE', 65)).toBe('HIRE');
    expect(clampVerdict('STRONG_HIRE', 50)).toBe('NO_HIRE');
    expect(clampVerdict('STRONG_NO_HIRE', 90)).toBe('HIRE');
    expect(clampVerdict('NO_HIRE', 72)).toBe('HIRE');
    expect(clampVerdict('HIRE', 30)).toBe('NO_HIRE');
    for (const v of verdictSchema.options)
      expect(clampVerdict(v, 62)).toBe(
        v === 'STRONG_HIRE' ? 'HIRE' : v === 'STRONG_NO_HIRE' ? 'NO_HIRE' : v,
      );
  });
});

describe('AI output and requests', () => {
  it('requires evidence on every finding and validates refs', () => {
    const finding = {
      title: 'Clear ownership',
      detail: 'Owned the incident end to end.',
      evidence: [{ kind: 'behavioral_quote', segmentIndex: 3, quote: 'I owned the rollback' }],
    };
    const output = {
      verdict: 'HIRE',
      justification: 'x'.repeat(120),
      strengths: [finding],
      concerns: [],
    };
    expect(verdictOutputSchema.safeParse(output).success).toBe(true);
    expect(
      verdictOutputSchema.safeParse({ ...output, strengths: [{ ...finding, evidence: [] }] })
        .success,
    ).toBe(false);
    expect(
      reportEvidenceRefSchema.safeParse({ kind: 'review_comment', commentId: 'nope' }).success,
    ).toBe(false);
    expect(
      reportEvidenceRefSchema.safeParse({ kind: 'rubric_criterion', key: 'R-2' }).success,
    ).toBe(true);
    expect(
      candidateFeedbackOutputSchema.safeParse({ strengths: [], growthAreas: [], closing: 'x' })
        .success,
    ).toBe(false);
  });

  it('adjustment requests: score for parts, verdict for the verdict, reason required', () => {
    const base = { version: 1, reason: 'Reviewed the recording again' };
    expect(
      reportAdjustmentRequestSchema.safeParse({ ...base, target: 'tests', score: 72.5 }).success,
    ).toBe(true);
    expect(
      reportAdjustmentRequestSchema.safeParse({ ...base, target: 'tests', score: null }).success,
    ).toBe(true);
    expect(
      reportAdjustmentRequestSchema.safeParse({ ...base, target: 'tests', score: 72.55 }).success,
    ).toBe(false);
    expect(
      reportAdjustmentRequestSchema.safeParse({ ...base, target: 'tests', verdict: 'HIRE' })
        .success,
    ).toBe(false);
    expect(
      reportAdjustmentRequestSchema.safeParse({ ...base, target: 'verdict', verdict: 'HIRE' })
        .success,
    ).toBe(true);
    expect(
      reportAdjustmentRequestSchema.safeParse({
        version: 1,
        target: 'verdict',
        verdict: 'HIRE',
        reason: 'short',
      }).success,
    ).toBe(false);
    expect(
      reportAdjustmentRequestSchema.safeParse({ ...base, target: 'tests', score: 50, extra: 1 })
        .success,
    ).toBe(false);
  });

  it('privacy settings and deletion confirmation are whitelisted', () => {
    expect(
      privacySettingsSchema.safeParse({ retentionDays: 90, candidateFeedback: true }).success,
    ).toBe(true);
    expect(
      privacySettingsSchema.safeParse({ retentionDays: 3, candidateFeedback: true }).success,
    ).toBe(false);
    expect(dataDeletionRequestSchema.safeParse({ confirm: 'DELETE' }).success).toBe(true);
    expect(dataDeletionRequestSchema.safeParse({ confirm: 'yes' }).success).toBe(false);
  });
});
