import { describe, expect, it } from 'vitest';
import { canTransition, jobInputSchema, jobPatchSchema } from './hiring.js';
import {
  frozenTechnicalQuestionListSchema,
  technicalInterviewEvaluationSchema,
  technicalInterviewScore,
  technicalQuestionRegenerateRequestSchema,
  technicalQuestionsGenerateRequestSchema,
  technicalQuestionsOutputSchema,
} from './technical-interview.js';
import {
  technicalInterviewQuestionInputSchema,
  technicalInterviewWeightsSchema,
  technicalQuestionId,
} from './technical-interview-protocol.js';

const uuid = '0190a5b8-0000-7000-8000-000000000001';
const baseJob = {
  title: 'Contador senior',
  description:
    'Cierre mensual, conciliaciones bancarias y notas bajo NIIF para una empresa mediana.',
  level: 'SENIOR',
  stack: ['Excel', 'NIIF'],
  language: 'es',
  category: 'ACCOUNTING',
  template: 'ACCOUNTING',
  behavioralPersonaId: uuid,
  defensePersonaId: uuid,
} as const;
const question = (i: number) => ({ text: `Pregunta técnica número ${String(i)} sobre el puesto` });
const questions = (n: number) => Array.from({ length: n }, (_, i) => question(i + 1));

describe('job evaluation mode (contract)', () => {
  it('defaults to CHALLENGE with an empty question list and 30/70 weights', () => {
    const job = jobInputSchema.parse(baseJob);
    expect(job.evaluationMode).toBe('CHALLENGE');
    expect(job.technicalInterviewQuestions).toEqual([]);
    expect(job.technicalInterviewWeights).toEqual({ behavioral: 30, technical: 70 });
    // Los pesos del modo CHALLENGE no cambian.
    expect(job.weights).toEqual({ behavioral: 20, tests: 30, review: 25, defense: 25 });
  });

  it('accepts TECHNICAL_INTERVIEW for every category with 3 to 8 questions', () => {
    for (const n of [5, 6, 8]) {
      const job = jobInputSchema.safeParse({
        ...baseJob,
        evaluationMode: 'TECHNICAL_INTERVIEW',
        technicalInterviewQuestions: questions(n),
      });
      expect(job.success).toBe(true);
    }
  });

  it('rejects TECHNICAL_INTERVIEW with fewer than 3 or more than 8 questions', () => {
    for (const n of [0, 2, 9]) {
      const job = jobInputSchema.safeParse({
        ...baseJob,
        evaluationMode: 'TECHNICAL_INTERVIEW',
        technicalInterviewQuestions: questions(n),
      });
      expect(job.success).toBe(false);
    }
  });

  it('lets a CHALLENGE job keep an incomplete draft list (at most 8)', () => {
    expect(
      jobInputSchema.safeParse({ ...baseJob, technicalInterviewQuestions: questions(2) }).success,
    ).toBe(true);
    expect(
      jobInputSchema.safeParse({ ...baseJob, technicalInterviewQuestions: questions(9) }).success,
    ).toBe(false);
  });

  it('validates each question: text 10..400 and optional expected points up to 600', () => {
    expect(technicalInterviewQuestionInputSchema.safeParse({ text: 'corta' }).success).toBe(false);
    expect(technicalInterviewQuestionInputSchema.safeParse({ text: 'x'.repeat(401) }).success).toBe(
      false,
    );
    expect(
      technicalInterviewQuestionInputSchema.safeParse({
        text: 'Una pregunta válida',
        expectedPoints: 'y'.repeat(601),
      }).success,
    ).toBe(false);
    // Vacío o ausente = sin nota (null).
    expect(
      technicalInterviewQuestionInputSchema.parse({
        text: 'Una pregunta válida',
        expectedPoints: '',
      }).expectedPoints,
    ).toBeNull();
    expect(
      technicalInterviewQuestionInputSchema.parse({ text: 'Una pregunta válida' }).expectedPoints,
    ).toBeNull();
    // Lista blanca: campos desconocidos se rechazan.
    expect(
      technicalInterviewQuestionInputSchema.safeParse({ text: 'Una pregunta válida', id: 'x' })
        .success,
    ).toBe(false);
  });

  it('requires the technical weights to add up to 100', () => {
    expect(
      technicalInterviewWeightsSchema.safeParse({ behavioral: 40, technical: 60 }).success,
    ).toBe(true);
    expect(
      technicalInterviewWeightsSchema.safeParse({ behavioral: 40, technical: 50 }).success,
    ).toBe(false);
  });

  it('the PATCH has no defaults (a title-only PATCH does not reset the mode)', () => {
    expect(jobPatchSchema.parse({ title: 'Nuevo título' })).toEqual({ title: 'Nuevo título' });
  });
});

describe('interview state machine (technical mode)', () => {
  it('goes BEHAVIORAL -> TECHNICAL -> EVALUATING', () => {
    expect(canTransition('BEHAVIORAL', 'TECHNICAL')).toBe(true);
    expect(canTransition('TECHNICAL', 'EVALUATING')).toBe(true);
    expect(canTransition('TECHNICAL', 'CANCELLED')).toBe(true);
  });

  it('never mixes the technical interview with the challenge path', () => {
    expect(canTransition('TECHNICAL', 'GRADING')).toBe(false);
    expect(canTransition('TECHNICAL', 'DEFENSE')).toBe(false);
    expect(canTransition('CHALLENGE', 'TECHNICAL')).toBe(false);
    expect(canTransition('CONSENTED', 'TECHNICAL')).toBe(false);
  });
});

describe('question generation contracts', () => {
  const job = {
    title: 'QA Engineer',
    description: 'Automatización de pruebas end to end y de API para un producto SaaS.',
    level: 'MID',
    stack: ['Playwright'],
    category: 'QA',
    language: 'en',
  } as const;

  it('defaults the count to 6 and bounds it to 3..8', () => {
    expect(technicalQuestionsGenerateRequestSchema.parse({ job }).count).toBe(6);
    expect(technicalQuestionsGenerateRequestSchema.safeParse({ job, count: 3 }).success).toBe(true);
    expect(technicalQuestionsGenerateRequestSchema.safeParse({ job, count: 2 }).success).toBe(
      false,
    );
    expect(technicalQuestionsGenerateRequestSchema.safeParse({ job, count: 9 }).success).toBe(
      false,
    );
  });

  it('regenerate requires an index inside the list', () => {
    expect(
      technicalQuestionRegenerateRequestSchema.safeParse({ job, questions: questions(3), index: 2 })
        .success,
    ).toBe(true);
    expect(
      technicalQuestionRegenerateRequestSchema.safeParse({ job, questions: questions(3), index: 3 })
        .success,
    ).toBe(false);
  });

  it('rejects unknown fields (whitelist)', () => {
    expect(
      technicalQuestionsGenerateRequestSchema.safeParse({ job, count: 6, prompt: 'x' }).success,
    ).toBe(false);
  });

  it('validates the AI output (expected points required from the model)', () => {
    expect(
      technicalQuestionsOutputSchema.safeParse({
        questions: [{ text: 'Una pregunta válida', expectedPoints: 'Cubre X, Y y Z.' }],
      }).success,
    ).toBe(true);
    expect(
      technicalQuestionsOutputSchema.safeParse({ questions: [{ text: 'Una pregunta válida' }] })
        .success,
    ).toBe(false);
  });

  it('frozen question ids follow the order t1..t8', () => {
    expect(technicalQuestionId(0)).toBe('t1');
    expect(technicalQuestionId(7)).toBe('t8');
    expect(
      frozenTechnicalQuestionListSchema.safeParse([
        { id: 't9', order: 1, text: 'Una pregunta válida', expectedPoints: null },
      ]).success,
    ).toBe(false);
  });
});

describe('technical interview score', () => {
  const q = (id: string, score: number | null, asked = true) => ({
    questionId: id,
    asked,
    followUpAsked: false,
    honestUnknown: false,
    score,
    rationale: 'ok',
    coverage: '',
    evidence: [],
  });
  const evaluation = (items: ReturnType<typeof q>[]) =>
    technicalInterviewEvaluationSchema.parse({
      questions: items,
      strengths: [],
      concerns: [],
      summary: 'ok',
      recommendation: 'mixed',
    });

  it('maps the 0..4 average to 0..100', () => {
    expect(technicalInterviewScore(evaluation([q('t1', 4), q('t2', 2)]))).toBe(75);
    expect(technicalInterviewScore(evaluation([q('t1', 0), q('t2', 0)]))).toBe(0);
  });

  it('ignores asked questions without evidence (null) but counts unasked ones as 0', () => {
    expect(technicalInterviewScore(evaluation([q('t1', 4), q('t2', null)]))).toBe(100);
    expect(technicalInterviewScore(evaluation([q('t1', 4), q('t2', null, false)]))).toBe(50);
  });

  it('is null when no question has a score', () => {
    expect(technicalInterviewScore(evaluation([q('t1', null), q('t2', null, false)]))).toBeNull();
  });
});
