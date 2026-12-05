import { randomUUID } from 'node:crypto';
import {
  COMPARE_EVIDENCE_PER_FINDING,
  COMPARE_TOP_FINDINGS,
  jobCandidateCompareItemSchema,
  type ReportFinding,
} from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import {
  sortCompareItems,
  toCompareItem,
  topFindings,
  type CompareSourceRow,
} from './report-compare.js';

const finding = (n: number, evidence = 3): ReportFinding => ({
  title: `Finding ${String(n)}`,
  detail: 'Detail long enough for the contract.',
  evidence: Array.from({ length: evidence }, (_, i) => ({
    ref: { kind: 'rubric_criterion' as const, key: `R-${String(i + 1)}` },
    label: `R-${String(i + 1)}`,
    excerpt: null,
    startMs: null,
  })),
});

const parts = [
  {
    key: 'behavioral',
    weight: 20,
    effectiveWeight: 20,
    computedScore: 70,
    score: 70,
    adjusted: false,
    status: 'ok',
    sources: ['behavioral'],
  },
  {
    key: 'tests',
    weight: 80,
    effectiveWeight: 80,
    computedScore: 60,
    score: 65,
    adjusted: true,
    status: 'ok',
    sources: ['insights'],
  },
];

function row(overrides: Partial<CompareSourceRow['report']> = {}, name = 'Ana'): CompareSourceRow {
  return {
    id: randomUUID(),
    status: 'COMPLETED',
    decision: 'PENDING',
    decidedAt: null,
    dataPurgedAt: null,
    candidate: { id: randomUUID(), name },
    report: {
      score: 66,
      computedScore: 62,
      verdict: 'HIRE',
      verdictAdjusted: false,
      needsHumanReview: false,
      renormalized: false,
      parts,
      narrative: {
        justification: 'x',
        strengths: [finding(1), finding(2), finding(3), finding(4)],
        concerns: [finding(5, 1)],
      },
      generatedAt: new Date('2027-01-01T00:00:00Z'),
      ...overrides,
    },
  };
}

describe('report compare (pure)', () => {
  it('keeps the first findings and evidence with their positions in the report', () => {
    const top = topFindings([finding(1), finding(2), finding(3), finding(4)]);
    expect(top).toHaveLength(COMPARE_TOP_FINDINGS);
    expect(top.map((f) => f.index)).toEqual([0, 1, 2]);
    expect(top[0]?.evidence).toHaveLength(COMPARE_EVIDENCE_PER_FINDING);
    expect(top[0]?.evidence.map((e) => e.evidenceIndex)).toEqual([0, 1]);
  });

  it('copies parts, totals and verdict as stored and validates against the contract', () => {
    const item = toCompareItem(row());
    expect(jobCandidateCompareItemSchema.parse(item)).toEqual(item);
    expect(item.parts).toEqual(parts);
    expect(item).toMatchObject({
      score: 66,
      computedScore: 62,
      verdict: 'HIRE',
      strengthCount: 4,
      concernCount: 1,
      narrativeMissing: false,
      dataPurged: false,
    });
  });

  it('carries the hiring decision and its date, never a reason', () => {
    const decidedAt = new Date('2027-01-02T10:00:00Z');
    const item = toCompareItem({ ...row(), decision: 'HIRED', decidedAt });
    expect(jobCandidateCompareItemSchema.parse(item)).toEqual(item);
    expect(item).toMatchObject({ decision: 'HIRED', decidedAt: decidedAt.toISOString() });
    expect(Object.keys(item)).not.toContain('decisionReason');
    // Sin decisión no hay fecha (aunque quede una vieja en la fila).
    expect(toCompareItem({ ...row(), decidedAt }).decidedAt).toBeNull();
  });

  it('keeps TECHNICAL_INTERVIEW parts (behavioral + technical) and technical quotes as stored', () => {
    const tiParts = [
      { ...parts[0], weight: 40, effectiveWeight: 40 },
      { ...parts[0], key: 'technical', weight: 60, effectiveWeight: 60, sources: ['technical'] },
    ];
    const quote: ReportFinding = {
      title: 'Explains indexes',
      detail: 'Detail long enough for the contract.',
      evidence: [
        {
          ref: { kind: 'technical_quote', segmentIndex: 2, quote: 'I would add an index' },
          label: 'Technical · 00:42',
          excerpt: 'I would add an index',
          startMs: 42_000,
        },
      ],
    };
    const item = toCompareItem(
      row({ parts: tiParts, narrative: { justification: 'x', strengths: [quote], concerns: [] } }),
    );
    expect(jobCandidateCompareItemSchema.parse(item)).toEqual(item);
    expect(item.parts.map((p) => p.key)).toEqual(['behavioral', 'technical']);
    expect(item.strengths[0]?.evidence[0]?.evidence.ref.kind).toBe('technical_quote');
  });

  it('tolerates a missing narrative or an unknown verdict without inventing data', () => {
    const item = toCompareItem(row({ narrative: null, verdict: 'MAYBE' }));
    expect(item).toMatchObject({
      verdict: null,
      strengths: [],
      concerns: [],
      strengthCount: 0,
      narrativeMissing: true,
    });
  });

  it('sorts by score desc with unscored last, then by name', () => {
    const items = [
      toCompareItem(row({ score: null }, 'Zoe')),
      toCompareItem(row({ score: 50 }, 'Bea')),
      toCompareItem(row({ score: 80 }, 'Carl')),
      toCompareItem(row({ score: 50 }, 'Abel')),
    ];
    expect(sortCompareItems(items).map((i) => i.candidateName)).toEqual([
      'Carl',
      'Abel',
      'Bea',
      'Zoe',
    ]);
  });
});
