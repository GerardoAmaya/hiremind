import { randomUUID } from 'node:crypto';
import {
  REDACTED_QUOTE,
  reportViewSchema,
  type ReportView,
  type VerdictOutput,
} from '@hiremind/shared';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import {
  emptyCatalog,
  redactQuotes,
  verifyNarrative,
  type EvidenceCatalog,
} from './report-evidence.js';
import { renderReportPdf } from './report-pdf.js';
import { carryAdjustments, computeParts, resolveVerdict, withTotals } from './report-scoring.js';

/** F7 · Funciones puras del informe: puntaje determinista, bandas, evidencia, redacción y PDF. */

const WEIGHTS = { behavioral: 20, tests: 30, review: 30, defense: 20 };

describe('report scoring', () => {
  it('computes the weighted score deterministically from the parts', () => {
    const input = {
      weights: WEIGHTS,
      template: 'PRODUCT' as const,
      behavioralScore: 70,
      defenseScore: 50,
      gradeParts: [
        { key: 'insights' as const, score: 80 },
        { key: 'rubric' as const, score: 60 },
      ],
    };
    const parts = computeParts(input);
    expect(parts.map((p) => [p.key, p.score, p.status])).toEqual([
      ['behavioral', 70, 'ok'],
      ['tests', 80, 'ok'],
      ['review', 60, 'ok'],
      ['defense', 50, 'ok'],
    ]);
    const totals = withTotals(parts);
    // 0.2*70 + 0.3*80 + 0.3*60 + 0.2*50 = 66
    expect(totals).toMatchObject({ score: 66, computedScore: 66, renormalized: false });
    expect(totals.missingParts).toEqual([]);
    // Determinista: la misma entrada da el mismo resultado.
    expect(computeParts(input)).toEqual(parts);
  });

  it('renormalizes over the present parts and flags the missing ones', () => {
    const parts = computeParts({
      weights: WEIGHTS,
      template: 'PRODUCT',
      behavioralScore: 70,
      defenseScore: null,
      gradeParts: null,
    });
    const totals = withTotals(parts);
    expect(totals.score).toBe(70);
    expect(totals.renormalized).toBe(true);
    expect(totals.missingParts).toEqual(['tests', 'review', 'defense']);
    expect(totals.parts.find((p) => p.key === 'behavioral')?.effectiveWeight).toBe(100);
    expect(totals.parts.find((p) => p.key === 'defense')?.status).toBe('missing');
  });

  it('TECHNICAL_INTERVIEW mode scores only behavioral + technical with their own weights', () => {
    const parts = computeParts({
      evaluationMode: 'TECHNICAL_INTERVIEW',
      weights: WEIGHTS,
      technicalWeights: { behavioral: 30, technical: 70 },
      technicalScore: 80,
      template: null,
      behavioralScore: 60,
      defenseScore: null,
      gradeParts: null,
    });
    expect(parts.map((p) => [p.key, p.weight, p.score])).toEqual([
      ['behavioral', 30, 60],
      ['technical', 70, 80],
    ]);
    const totals = withTotals(parts);
    expect(totals.score).toBeCloseTo(74, 5);
    expect(totals.missingParts).toEqual([]);
  });

  it('TECHNICAL_INTERVIEW mode renormalizes when the technical round failed', () => {
    const totals = withTotals(
      computeParts({
        evaluationMode: 'TECHNICAL_INTERVIEW',
        weights: WEIGHTS,
        technicalWeights: { behavioral: 30, technical: 70 },
        technicalScore: null,
        template: null,
        behavioralScore: 60,
        defenseScore: null,
        gradeParts: null,
      }),
    );
    expect(totals.score).toBe(60);
    expect(totals.missingParts).toEqual(['technical']);
  });

  it('CHALLENGE mode ignores the technical weights (unchanged behavior)', () => {
    const parts = computeParts({
      evaluationMode: 'CHALLENGE',
      weights: WEIGHTS,
      technicalWeights: { behavioral: 30, technical: 70 },
      technicalScore: 99,
      template: 'PRODUCT',
      behavioralScore: 70,
      defenseScore: 50,
      gradeParts: [
        { key: 'insights', score: 80 },
        { key: 'rubric', score: 60 },
      ],
    });
    expect(parts.map((p) => p.key)).toEqual(['behavioral', 'tests', 'review', 'defense']);
  });

  it('a zero weight part does not count and is not missing', () => {
    const totals = withTotals(
      computeParts({
        weights: { behavioral: 50, tests: 0, review: 0, defense: 50 },
        template: null,
        behavioralScore: 40,
        defenseScore: 60,
        gradeParts: null,
      }),
    );
    expect(totals).toMatchObject({ score: 50, renormalized: false, missingParts: [] });
  });

  it('keeps manual adjustments when recomputing (regenerate)', () => {
    const base = computeParts({
      weights: WEIGHTS,
      template: 'PRODUCT',
      behavioralScore: 70,
      defenseScore: 50,
      gradeParts: [
        { key: 'insights', score: 80 },
        { key: 'rubric', score: 60 },
      ],
    });
    const adjusted = base.map((p) =>
      p.key === 'defense' ? { ...p, score: 90, adjusted: true } : p,
    );
    const fresh = computeParts({
      weights: WEIGHTS,
      template: 'PRODUCT',
      behavioralScore: 75,
      defenseScore: 55,
      gradeParts: [
        { key: 'insights', score: 80 },
        { key: 'rubric', score: 60 },
      ],
    });
    const carried = carryAdjustments(fresh, adjusted);
    const defense = carried.find((p) => p.key === 'defense');
    expect(defense).toMatchObject({ computedScore: 55, score: 90, adjusted: true });
    const totals = withTotals(carried);
    // Sistema: 15 + 24 + 18 + 11 = 68; vigente: 15 + 24 + 18 + 18 = 75.
    expect(totals.computedScore).toBe(68);
    expect(totals.score).toBe(75);
  });
});

describe('verdict bands', () => {
  const base = {
    clampedBefore: false,
    humanVerdict: null,
    verdictAdjusted: false,
    reasons: [],
    missingParts: [],
    partialGrade: false,
  } as const;

  it('accepts an AI verdict inside the band', () => {
    const state = resolveVerdict({ ...base, score: 85, proposed: 'STRONG_HIRE' });
    expect(state).toMatchObject({
      aiVerdict: 'STRONG_HIRE',
      verdict: 'STRONG_HIRE',
      verdictClamped: false,
      needsHumanReview: false,
      reviewReasons: [],
    });
  });

  it('clamps an AI verdict outside the band and records the reason', () => {
    const high = resolveVerdict({ ...base, score: 30, proposed: 'STRONG_HIRE' });
    expect(high.aiVerdict).not.toBe('STRONG_HIRE');
    expect(['NO_HIRE', 'STRONG_NO_HIRE']).toContain(high.aiVerdict);
    expect(high.verdictClamped).toBe(true);
    expect(high.reviewReasons).toContain('verdict_clamped');
    const low = resolveVerdict({ ...base, score: 90, proposed: 'STRONG_NO_HIRE' });
    expect(['HIRE', 'STRONG_HIRE']).toContain(low.aiVerdict);
  });

  it('a human verdict wins, has no band and clears the human review flag', () => {
    const state = resolveVerdict({
      ...base,
      score: 30,
      proposed: 'NO_HIRE',
      humanVerdict: 'HIRE',
      verdictAdjusted: true,
      reasons: ['insufficient_evidence'],
    });
    expect(state).toMatchObject({ verdict: 'HIRE', aiVerdict: 'NO_HIRE', needsHumanReview: false });
  });

  it('missing parts, no score and insufficient evidence require human review', () => {
    const state = resolveVerdict({
      ...base,
      score: null,
      proposed: 'HIRE',
      missingParts: ['behavioral', 'tests', 'review', 'defense'],
      reasons: ['insufficient_evidence'],
    });
    expect(state.aiVerdict).toBeNull();
    expect(state.verdict).toBeNull();
    expect(state.needsHumanReview).toBe(true);
    expect(state.reviewReasons).toEqual(['insufficient_evidence', 'missing_parts', 'no_score']);
  });
});

describe('report evidence', () => {
  const commentId = randomUUID();
  const catalog: EvidenceCatalog = {
    ...emptyCatalog('es'),
    behavioral: [
      {
        index: 1,
        text: 'Lideré la migración del monolito y medí la latencia cada semana.',
        startMs: 65_000,
      },
    ],
    defense: [{ index: 3, text: 'Prioricé pedir y pagar porque baja la fila.', startMs: 5_000 }],
    tests: [{ storyKey: 'HU-1', criterionKey: 'AC-1', passed: 3, total: 4 }],
    comments: [
      {
        id: commentId,
        path: 'src/app.ts',
        line: 12,
        severity: 'major',
        dimension: 'correctness',
        title: 'Falta validar el monto',
        quote: 'const total = amount * qty;',
      },
    ],
    rubric: [{ key: 'R-1', title: 'Prioriza con datos', level: 3, justification: 'Usa métricas.' }],
  };

  const output = (evidence: VerdictOutput['strengths'][number]['evidence']): VerdictOutput => ({
    verdict: 'HIRE',
    justification: 'x'.repeat(120),
    strengths: [{ title: 'Liderazgo', detail: 'Lideró con datos.', evidence }],
    concerns: [
      {
        title: 'Inventado',
        detail: 'Sin evidencia real.',
        evidence: [{ kind: 'qa_bug', bugKey: 'BUG-9' }],
      },
    ],
  });

  it('keeps only links that resolve to items of this interview', () => {
    const verified = verifyNarrative(
      output([
        { kind: 'behavioral_quote', segmentIndex: 1, quote: 'medí la latencia' },
        { kind: 'behavioral_quote', segmentIndex: 1, quote: 'medí la latencia cada semana' },
        { kind: 'behavioral_quote', segmentIndex: 1, quote: 'usé kafka en producción' },
        { kind: 'defense_quote', segmentIndex: 9, quote: 'baja la fila' },
        { kind: 'test_criterion', storyKey: 'HU-1', criterionKey: 'AC-1' },
        { kind: 'review_comment', commentId },
        { kind: 'rubric_criterion', key: 'R-1' },
        { kind: 'review_comment', commentId: randomUUID() },
      ]),
      catalog,
    );
    expect(verified.verifiedLinks).toBe(4);
    // duplicado + cita inventada + segmento inexistente + comentario ajeno + bug inventado.
    expect(verified.discarded).toBe(5);
    // El hallazgo sin evidencia válida se descarta entero.
    expect(verified.concerns).toEqual([]);
    const [strength] = verified.strengths;
    expect(strength?.evidence.map((e) => e.ref.kind)).toEqual([
      'behavioral_quote',
      'test_criterion',
      'review_comment',
      'rubric_criterion',
    ]);
    expect(strength?.evidence[0]).toMatchObject({
      startMs: 65_000,
      label: 'Ronda conductual, segmento 1 (01:05)',
    });
  });

  it('a partial-word quote does not count', () => {
    const verified = verifyNarrative(
      output([{ kind: 'defense_quote', segmentIndex: 3, quote: 'ja la fi' }]),
      catalog,
    );
    expect(verified.verifiedLinks).toBe(0);
  });

  it('redacts candidate quotes and transcript excerpts but keeps code quotes', () => {
    const narrative = verifyNarrative(
      output([
        { kind: 'behavioral_quote', segmentIndex: 1, quote: 'medí la latencia' },
        { kind: 'review_comment', commentId },
      ]),
      catalog,
    );
    const redacted = redactQuotes({ strengths: narrative.strengths });
    const [quote, code] = redacted.strengths[0]?.evidence ?? [];
    expect(quote?.ref).toMatchObject({ kind: 'behavioral_quote', quote: REDACTED_QUOTE });
    expect(quote?.excerpt).toBeNull();
    expect(code?.excerpt).toBe('const total = amount * qty;');
    expect(JSON.stringify(redacted)).not.toContain('latencia');
  });
});

describe('report PDF', () => {
  function view(overrides: Partial<ReportView> = {}): ReportView {
    const now = new Date().toISOString();
    return reportViewSchema.parse({
      id: randomUUID(),
      interviewId: randomUUID(),
      status: 'READY',
      version: 2,
      attempt: 1,
      language: 'es',
      template: 'PRODUCT',
      evaluationMode: 'CHALLENGE',
      candidate: { id: randomUUID(), name: 'Ana Pérez <script>alert(1)</script>' },
      job: { id: randomUUID(), title: 'Product Owner', level: 'SENIOR' },
      parts: withTotals(
        computeParts({
          weights: WEIGHTS,
          template: 'PRODUCT',
          behavioralScore: 70,
          defenseScore: null,
          gradeParts: [
            { key: 'insights', score: 80 },
            { key: 'rubric', score: 60 },
          ],
        }),
      ).parts,
      computedScore: 70,
      score: 70,
      renormalized: true,
      missingParts: ['defense'],
      allowedVerdicts: ['HIRE', 'NO_HIRE'],
      aiVerdict: 'HIRE',
      verdict: 'HIRE',
      verdictAdjusted: false,
      verdictClamped: false,
      needsHumanReview: true,
      reviewReasons: ['missing_parts'],
      narrative: {
        justification: 'Prioriza con datos y defiende sus decisiones con métricas concretas.',
        strengths: [
          {
            title: 'Prioriza con datos',
            detail: 'Usa métricas para decidir.',
            evidence: [
              {
                ref: { kind: 'rubric_criterion', key: 'R-1' },
                label: 'R-1 · Prioriza con datos (nivel 3/4)',
                excerpt: 'Usa métricas.',
                startMs: null,
              },
            ],
          },
        ],
        concerns: [],
      },
      narrativeError: null,
      promptRef: 'verdict@1',
      provider: 'fake',
      model: 'fake',
      aiCallIds: [],
      discardedEvidence: 1,
      candidateFeedback: { enabled: false, status: 'none', generatedAt: null, content: null },
      adjustments: 1,
      dataPurgedAt: null,
      generatedAt: now,
      updatedAt: now,
      ...overrides,
    });
  }

  async function text(pdf: Buffer): Promise<string> {
    const doc = await getDocument({ data: new Uint8Array(pdf), useSystemFonts: false }).promise;
    let out = '';
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      out += content.items.map((item) => ('str' in item ? item.str : '')).join(' ');
      out += '\n';
    }
    await doc.cleanup();
    return out;
  }

  it('renders a PDF with the report text and no active content', async () => {
    const v = view();
    const pdf = await renderReportPdf({
      organizationName: 'Acme',
      view: v,
      adjustments: [
        {
          target: 'review',
          fromScore: 55,
          toScore: 60,
          fromVerdict: null,
          toVerdict: null,
          reason: 'El review penalizó un estilo aceptado por el equipo.',
          createdAt: new Date(),
          actor: { name: 'Owner' },
        },
      ],
    });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const raw = pdf.toString('latin1');
    for (const marker of ['/JavaScript', '/JS', '/OpenAction', '/AA', '/Launch', '/EmbeddedFile']) {
      expect(raw).not.toContain(marker);
    }
    const extracted = (await text(pdf)).replace(/\s+/g, ' ');
    expect(extracted).toContain('Product Owner');
    expect(extracted).toContain('Prioriza con datos');
    expect(extracted).toContain('Acme');
    // El nombre se imprime como texto, nunca se interpreta.
    expect(extracted).toContain('<script>');
    expect(extracted).toContain('El review penalizó');
  });

  it('renders in English when the report language is en', async () => {
    const pdf = await renderReportPdf({
      organizationName: 'Acme',
      view: view({ language: 'en', narrative: null, narrativeError: 'budget_exceeded' }),
      adjustments: [],
    });
    const extracted = (await text(pdf)).replace(/\s+/g, ' ');
    expect(extracted).toMatch(/report/i);
    expect(extracted).toContain('Product Owner');
  });
});
