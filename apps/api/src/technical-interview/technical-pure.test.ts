import {
  behavioralQuestionsOutputSchema,
  technicalInterviewEvaluationSchema,
  technicalInterviewScore,
  technicalQuestionsOutputSchema,
  type TechnicalInterviewEvaluation,
} from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { FixtureTechnicalAi, type TechnicalAi } from './technical-ai.js';
import { verifyTechnicalEvaluation, type TechnicalSegment } from './technical-evidence.js';

/** Modo TECHNICAL_INTERVIEW · Funciones puras: verificación de citas e IA de demo (sin red). */

const SEGMENTS: TechnicalSegment[] = [
  { speaker: 'interviewer', text: '¿Cómo diseñarías la paginación?', startMs: 0 },
  {
    speaker: 'candidate',
    text: 'Usaría paginación por cursor sobre un índice compuesto.',
    startMs: 4_000,
  },
  { speaker: 'interviewer', text: '¿Y el aislamiento entre empresas?', startMs: 20_000 },
  { speaker: 'candidate', text: 'La verdad no lo sé, tendría que revisarlo.', startMs: 25_000 },
];

const IDS = ['t1', 't2', 't3', 't4', 't5'];

function evaluation(
  questions: TechnicalInterviewEvaluation['questions'],
): TechnicalInterviewEvaluation {
  return {
    questions,
    strengths: ['Domina la paginación'],
    concerns: [],
    summary: 'Resumen.',
    recommendation: 'yes',
  };
}

const q = (
  questionId: string,
  score: number | null,
  evidence: { segmentIndex: number; quote: string }[],
  asked = true,
) => ({
  questionId,
  asked,
  followUpAsked: false,
  honestUnknown: false,
  score,
  rationale: 'r',
  coverage: 'c',
  evidence,
});

describe('verifyTechnicalEvaluation', () => {
  it('keeps exact candidate quotes with their startMs and drops invented ones', () => {
    const { evaluation: result, discarded } = verifyTechnicalEvaluation(
      evaluation([
        q('t1', 4, [
          { segmentIndex: 1, quote: 'paginación por cursor' },
          { segmentIndex: 1, quote: 'usaría graphql federado' },
        ]),
        // Cita del entrevistador: nunca cuenta como evidencia del candidato.
        q('t2', 3, [{ segmentIndex: 0, quote: 'diseñarías la paginación' }]),
      ]),
      SEGMENTS,
      IDS,
      'es',
    );
    expect(result.questions).toHaveLength(5);
    expect(result.questions[0]).toMatchObject({
      questionId: 't1',
      score: 4,
      evidence: [{ segmentIndex: 1, quote: 'paginación por cursor', startMs: 4_000 }],
    });
    // Sin evidencia válida pierde el puntaje.
    expect(result.questions[1]).toMatchObject({ questionId: 't2', score: null, evidence: [] });
    // Las que la IA no devolvió quedan como no hechas.
    expect(result.questions.slice(2).every((x) => !x.asked && x.score === null)).toBe(true);
    expect(discarded).toBe(2);
  });

  it('a not-asked question never keeps a score; unknown and repeated ids are ignored', () => {
    const { evaluation: result, discarded } = verifyTechnicalEvaluation(
      evaluation([
        q('t1', 4, [{ segmentIndex: 1, quote: 'índice compuesto' }], false),
        q('t9', 4, [{ segmentIndex: 1, quote: 'índice compuesto' }]),
        q('t2', 1, [{ segmentIndex: 3, quote: 'no lo sé' }]),
        q('t2', 4, [{ segmentIndex: 1, quote: 'índice compuesto' }]),
      ]),
      SEGMENTS,
      IDS,
      'es',
    );
    expect(result.questions[0]).toMatchObject({ asked: false, score: null, evidence: [] });
    expect(result.questions[1]).toMatchObject({ questionId: 't2', score: 1 });
    expect(discarded).toBe(3);
  });

  it('the score averages 0-4 into 0-100 and counts unasked questions as zero', () => {
    const { evaluation: result } = verifyTechnicalEvaluation(
      evaluation([
        q('t1', 4, [{ segmentIndex: 1, quote: 'paginación por cursor' }]),
        q('t2', 2, [{ segmentIndex: 3, quote: 'tendría que revisarlo' }]),
      ]),
      SEGMENTS,
      ['t1', 't2'],
      'es',
    );
    expect(technicalInterviewScore(result)).toBe(75);
    const withUnasked = verifyTechnicalEvaluation(
      evaluation([q('t1', 4, [{ segmentIndex: 1, quote: 'paginación por cursor' }])]),
      SEGMENTS,
      ['t1', 't2'],
      'es',
    );
    expect(technicalInterviewScore(withUnasked.evaluation)).toBe(50);
  });
});

describe('FixtureTechnicalAi (demo without AI)', () => {
  const ai: TechnicalAi = new FixtureTechnicalAi();
  const job = {
    title: 'Contador Senior',
    description: 'Cierre mensual, conciliaciones bancarias y reportes para la gerencia.',
    level: 'SENIOR' as const,
    stack: ['Excel', 'NIIF'],
    category: 'ACCOUNTING' as const,
    language: 'es' as const,
  };

  it('drafts 1..3 valid, distinct short questions for the behavioral round', async () => {
    const ctx = { organizationId: 'org', correlationId: 'c' };
    const result = await ai.behavioralQuestions({ job, count: 3, keep: [], replacing: null }, ctx);
    expect(behavioralQuestionsOutputSchema.safeParse(result.data).success).toBe(true);
    expect(new Set(result.data.questions).size).toBe(3);
    expect(result.promptRef).toBe('behavioral-technical-questions@1#fixture');
    const [first] = result.data.questions;
    const again = await ai.behavioralQuestions(
      { job, count: 1, keep: [], replacing: first ?? null },
      ctx,
    );
    expect(again.data.questions).toHaveLength(1);
    expect(again.data.questions).not.toContain(first);
  });

  it('generates N valid, distinct questions with expected points', async () => {
    const result = await ai.questions(
      { job, count: 6, keep: [], replacing: null },
      { organizationId: 'org', correlationId: 'c' },
    );
    expect(technicalQuestionsOutputSchema.safeParse(result.data).success).toBe(true);
    expect(result.data.questions).toHaveLength(6);
    expect(new Set(result.data.questions.map((x) => x.text)).size).toBe(6);
    expect(result.promptRef).toBe('technical-questions@1#fixture');
    expect(result.provider).toBe('fixture');
  });

  it('a regenerated question never repeats the kept ones nor the replaced one', async () => {
    const first = await ai.questions(
      { job, count: 6, keep: [], replacing: null },
      { organizationId: 'org', correlationId: 'c' },
    );
    const texts = first.data.questions.map((x) => x.text);
    const again = await ai.questions(
      { job, count: 1, keep: texts.slice(1), replacing: texts[0] ?? null },
      { organizationId: 'org', correlationId: 'c' },
    );
    expect(again.data.questions).toHaveLength(1);
    expect(texts).not.toContain(again.data.questions[0]?.text);
  });

  it('evaluates with real quotes that survive the verification', async () => {
    const result = await ai.evaluate(
      {
        language: 'es',
        category: 'ACCOUNTING',
        job: { title: job.title, level: job.level },
        questions: [
          { id: 't1', order: 1, text: 'Pregunta uno de prueba', expectedPoints: null },
          { id: 't2', order: 2, text: 'Pregunta dos de prueba', expectedPoints: 'algo' },
        ],
        segments: SEGMENTS.map((s) => ({ speaker: s.speaker, text: s.text })),
      },
      { organizationId: 'org', correlationId: 'c' },
    );
    expect(technicalInterviewEvaluationSchema.safeParse(result.data).success).toBe(true);
    const { evaluation: verified, discarded } = verifyTechnicalEvaluation(
      result.data,
      SEGMENTS,
      ['t1', 't2'],
      'es',
    );
    expect(discarded).toBe(0);
    expect(verified.questions.map((x) => x.score)).toEqual([3, 1]);
    expect(verified.questions[1]?.honestUnknown).toBe(true);
  });
});
