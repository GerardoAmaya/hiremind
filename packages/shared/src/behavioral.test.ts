import { describe, expect, it } from 'vitest';
import {
  behavioralEvaluationSchema,
  behavioralScore,
  voiceCompleteRequestSchema,
  type BehavioralEvaluation,
} from './behavioral.js';

const competency = (key: string, score: number | null) => ({
  key,
  score,
  rationale: 'r',
  evidence: [],
});

const evaluation = (scores: (number | null)[]): BehavioralEvaluation =>
  behavioralEvaluationSchema.parse({
    competencies: [
      'communication',
      'ownership',
      'collaboration',
      'problem_solving',
      'adaptability',
    ].map((k, i) => competency(k, scores[i] ?? null)),
    stories: [],
    strengths: [],
    concerns: [],
    summary: 's',
    recommendation: 'mixed',
  });

describe('behavioralScore', () => {
  it('maps the 1-5 average to 0-100 ignoring nulls', () => {
    expect(behavioralScore(evaluation([5, 5, 5, 5, 5]))).toBe(100);
    expect(behavioralScore(evaluation([1, 1, null, null, null]))).toBe(20);
    expect(behavioralScore(evaluation([3, 4, null, 5, 3]))).toBe(75);
  });

  it('is null when no competency has evidence', () => {
    expect(behavioralScore(evaluation([null, null, null, null, null]))).toBeNull();
  });

  it('ignores the technical signal', () => {
    const base = evaluation([3, 4, null, 5, 3]);
    const weak = { ...base, technical: { ...technical, signal: 'WEAK' as const } };
    expect(behavioralScore(weak)).toBe(behavioralScore(base));
  });
});

const technical = {
  asked: 2,
  signal: 'ADEQUATE',
  summary: 'Razona trade-offs con ejemplos.',
  items: [
    {
      question: '¿Cuándo no usarías Redis?',
      evidenceQuote: 'no lo usaría como fuente de verdad',
      assessment: 'Distingue caché de persistencia.',
    },
  ],
};

describe('behavioralEvaluationSchema technical signal', () => {
  const raw = (extra: Record<string, unknown> = {}) => ({
    ...evaluation([3, 3, 3, 3, 3]),
    ...extra,
  });

  it('parses old evaluations without `technical`', () => {
    const parsed = behavioralEvaluationSchema.parse(raw());
    expect(parsed.technical).toBeUndefined();
  });

  it('parses a valid technical block', () => {
    expect(behavioralEvaluationSchema.parse(raw({ technical })).technical?.signal).toBe('ADEQUATE');
    expect(
      behavioralEvaluationSchema.safeParse(
        raw({ technical: { ...technical, signal: 'NOT_ASSESSED', items: [] } }),
      ).success,
    ).toBe(true);
  });

  it('rejects an unknown signal, too many items or a bad asked count', () => {
    const bad = (t: Record<string, unknown>) =>
      behavioralEvaluationSchema.safeParse(raw({ technical: { ...technical, ...t } })).success;
    expect(bad({ signal: 'EXCELLENT' })).toBe(false);
    expect(bad({ asked: 4 })).toBe(false);
    expect(bad({ items: Array.from({ length: 4 }, () => technical.items[0]) })).toBe(false);
    expect(bad({ items: [{ question: 'q', evidenceQuote: 'ab', assessment: 'a' }] })).toBe(false);
  });
});

describe('voiceCompleteRequestSchema', () => {
  const base = {
    endReason: 'completed',
    durationMs: 1000,
    provider: 'gemini-live',
    model: 'm',
    latency: { p50Ms: 900, p95Ms: 1400, samples: 4 },
    recording: null,
  };

  it('accepts ordered segments and rejects inverted ones', () => {
    const seg = { speaker: 'candidate', text: 'hola', startMs: 10, endMs: 20 };
    expect(voiceCompleteRequestSchema.safeParse({ ...base, segments: [seg] }).success).toBe(true);
    expect(
      voiceCompleteRequestSchema.safeParse({ ...base, segments: [{ ...seg, endMs: 5 }] }).success,
    ).toBe(false);
  });

  it('rejects unknown fields', () => {
    expect(voiceCompleteRequestSchema.safeParse({ ...base, segments: [], extra: 1 }).success).toBe(
      false,
    );
  });
});
