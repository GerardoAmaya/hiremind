import type { BehavioralEvaluation } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { normalizeForQuote, verifyEvaluation, type VerifiableSegment } from './evidence.js';

const segments: VerifiableSegment[] = [
  { speaker: 'interviewer', text: 'Cuéntame de una vez que lideraste una migración.' },
  {
    speaker: 'candidate',
    text: 'Lideré la migración de pagos a PostgreSQL; redujimos la latencia un 40%.',
  },
  { speaker: 'interviewer', text: '¿Y cómo manejaste el conflicto con el equipo?' },
  { speaker: 'candidate', text: 'Hablé con cada persona   y acordamos un plan.' },
];

function evaluation(overrides: Partial<BehavioralEvaluation> = {}): BehavioralEvaluation {
  const base = (key: BehavioralEvaluation['competencies'][number]['key']) => ({
    key,
    score: 4,
    rationale: 'r',
    evidence: [],
  });
  return {
    competencies: [
      {
        ...base('ownership'),
        evidence: [{ segmentIndex: 1, quote: 'lidere la migracion de pagos a postgresql' }],
      },
      {
        ...base('collaboration'),
        evidence: [
          { segmentIndex: 3, quote: 'Hablé con cada persona y acordamos un plan' },
          // Cita del entrevistador: no vale aunque sea textual.
          { segmentIndex: 2, quote: 'cómo manejaste el conflicto' },
        ],
      },
      {
        ...base('communication'),
        // Índice equivocado: la cita existe, pero en otro segmento.
        evidence: [{ segmentIndex: 3, quote: 'redujimos la latencia un 40%' }],
      },
      {
        ...base('problem_solving'),
        // Paráfrasis inventada.
        evidence: [{ segmentIndex: 1, quote: 'optimicé las consultas con índices' }],
      },
      { ...base('adaptability'), score: null, evidence: [] },
    ],
    stories: [
      {
        question: 'Migración',
        situation: 's',
        task: 't',
        action: 'a',
        result: 'r',
        completeness: 1,
        evidence: [
          { segmentIndex: 1, quote: 'redujimos la latencia un 40' },
          { segmentIndex: 99, quote: 'fuera de rango' },
        ],
      },
    ],
    strengths: [],
    concerns: [],
    summary: 'ok',
    recommendation: 'yes',
    ...overrides,
  };
}

describe('normalizeForQuote', () => {
  it('ignores case, accents, punctuation and extra whitespace', () => {
    expect(normalizeForQuote('  Lideré la MIGRACIÓN;   ¡de pagos!  ')).toBe(
      'lidere la migracion de pagos',
    );
    expect(normalizeForQuote('Señor, año 2024.')).toBe('senor ano 2024');
  });
});

describe('verifyEvaluation (anti-hallucination)', () => {
  const { evaluation: verified, discarded } = verifyEvaluation(evaluation(), segments);
  const byKey = new Map(verified.competencies.map((c) => [c.key, c]));

  it('keeps exact candidate quotes regardless of accents, case and punctuation', () => {
    expect(byKey.get('ownership')?.evidence).toHaveLength(1);
    expect(byKey.get('ownership')?.score).toBe(4);
    expect(byKey.get('collaboration')?.evidence).toEqual([
      { segmentIndex: 3, quote: 'Hablé con cada persona y acordamos un plan' },
    ]);
    expect(byKey.get('collaboration')?.score).toBe(4);
  });

  it('drops interviewer quotes, wrong indexes, out-of-range indexes and paraphrases', () => {
    expect(discarded).toBe(4);
    expect(verified.stories[0]?.evidence).toEqual([
      { segmentIndex: 1, quote: 'redujimos la latencia un 40' },
    ]);
  });

  it('nulls the score of competencies left without valid evidence', () => {
    expect(byKey.get('communication')).toMatchObject({ score: null, evidence: [] });
    expect(byKey.get('problem_solving')).toMatchObject({ score: null, evidence: [] });
    expect(byKey.get('adaptability')?.score).toBeNull();
  });

  it('only matches whole words, not fragments', () => {
    const result = verifyEvaluation(
      evaluation({
        competencies: evaluation().competencies.map((c) =>
          c.key === 'ownership'
            ? { ...c, evidence: [{ segmentIndex: 1, quote: 'ideré la mig' }] }
            : c,
        ),
      }),
      segments,
    );
    expect(result.evaluation.competencies.find((c) => c.key === 'ownership')?.score).toBeNull();
  });

  it('does not mutate the input', () => {
    const input = evaluation();
    verifyEvaluation(input, segments);
    expect(input.competencies[3]?.evidence).toHaveLength(1);
  });
});

describe('verifyEvaluation (technical signal)', () => {
  const technical = (items: { evidenceQuote: string }[], signal = 'STRONG' as const) => ({
    asked: 2,
    signal,
    summary: 's',
    items: items.map((i) => ({ question: 'q', assessment: 'a', ...i })),
  });

  it('leaves evaluations without `technical` untouched', () => {
    expect(verifyEvaluation(evaluation(), segments).evaluation.technical).toBeUndefined();
  });

  it('keeps verbatim candidate quotes and discards interviewer quotes and paraphrases', () => {
    const { evaluation: verified, discarded } = verifyEvaluation(
      evaluation({
        technical: technical([
          { evidenceQuote: 'Lideré la migración de pagos a PostgreSQL' },
          { evidenceQuote: 'cómo manejaste el conflicto' },
          { evidenceQuote: 'usé Redis como caché distribuida' },
        ]),
      }),
      segments,
    );
    expect(verified.technical?.items.map((i) => i.evidenceQuote)).toEqual([
      'Lideré la migración de pagos a PostgreSQL',
    ]);
    expect(verified.technical?.signal).toBe('STRONG');
    // 4 de la parte conductual + 2 técnicas.
    expect(discarded).toBe(6);
  });

  it('downgrades the signal to NOT_ASSESSED when no technical quote survives', () => {
    const { evaluation: verified } = verifyEvaluation(
      evaluation({ technical: technical([{ evidenceQuote: 'inventado por el modelo' }]) }),
      segments,
    );
    expect(verified.technical).toMatchObject({ signal: 'NOT_ASSESSED', items: [] });
  });
});
