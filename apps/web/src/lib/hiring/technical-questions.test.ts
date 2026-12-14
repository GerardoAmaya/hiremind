import { describe, expect, it } from 'vitest';
import type { TechnicalInterviewCandidateStatus } from '@hiremind/shared';
import {
  buildJobInput,
  emptyJobForm,
  toJobValues,
  validateJobStep,
  type JobForm,
} from './job-form';
import {
  canAddRow,
  emptyRow,
  moveRow,
  questionListProblem,
  questionsFromRows,
  rowProblem,
  rowsFromQuestions,
  technicalContextOf,
  type QuestionRow,
} from './technical-questions';
import {
  canEnterTechnical,
  technicalAction,
  technicalActionFromInterview,
  technicalRecovery,
} from '../technical/status';

const row = (text: string, expectedPoints = ''): QuestionRow => ({
  ...emptyRow(),
  text,
  expectedPoints,
});
const valid = (n: number) =>
  Array.from({ length: n }, (_, i) => row(`How would you design feature number ${String(i + 1)}?`));

const base: JobForm = {
  ...emptyJobForm('en'),
  title: 'Backend engineer',
  description: 'Own the booking APIs used by thousands of travellers every day.',
  stackText: 'Node.js, PostgreSQL',
  behavioralPersonaId: '0b9d1f8e-3c4a-4f5b-9a6d-1e2f3a4b5c6d',
  defensePersonaId: '1c8e2a9f-4d5b-4a6c-8b7e-2f3a4b5c6d7e',
};

describe('technical question rows', () => {
  it('round-trips questions and normalizes empty expected points to null', () => {
    const rows = rowsFromQuestions([
      { text: 'Explain eventual consistency.', expectedPoints: null },
      { text: 'How do you index a hot table?', expectedPoints: 'Covering indexes' },
    ]);
    expect(rows.map((r) => r.expectedPoints)).toEqual(['', 'Covering indexes']);
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
    expect(questionsFromRows([row('  Trim me please  ', '   ')])).toEqual([
      { text: 'Trim me please', expectedPoints: null },
    ]);
  });

  it('moves rows within bounds only', () => {
    const rows = valid(3);
    const moved = moveRow(rows, 0, 1);
    expect(moved.map((r) => r.key)).toEqual([rows[1]?.key, rows[0]?.key, rows[2]?.key]);
    expect(moveRow(rows, 0, -1).map((r) => r.key)).toEqual(rows.map((r) => r.key));
    expect(moveRow(rows, 2, 1).map((r) => r.key)).toEqual(rows.map((r) => r.key));
  });

  it('reports row and list problems with the contract limits', () => {
    expect(rowProblem(row('short'))).toBe('textShort');
    expect(rowProblem(row('x'.repeat(401)))).toBe('textLong');
    expect(rowProblem(row('A long enough question?', 'p'.repeat(601)))).toBe('pointsLong');
    expect(rowProblem(row('A long enough question?'))).toBeNull();

    expect(questionListProblem(valid(2))).toEqual({ kind: 'count', count: 2 });
    expect(questionListProblem(valid(3))).toBeNull();
    expect(questionListProblem(valid(9))).toEqual({ kind: 'count', count: 9 });
    expect(questionListProblem(valid(6))).toBeNull();
    expect(questionListProblem([...valid(5), row('tiny')])).toEqual({ kind: 'rows', first: 5 });
    const dup = [...valid(5), row('How would you design FEATURE number 1? ')];
    expect(questionListProblem(dup)).toEqual({ kind: 'duplicate', first: 5 });
    expect(canAddRow(valid(7))).toBe(true);
    expect(canAddRow(valid(8))).toBe(false);
  });

  it('builds the AI context only when step 1 passes the contract', () => {
    expect(
      technicalContextOf({ ...base, stack: ['Node.js'], description: 'too short' }),
    ).toBeNull();
    expect(technicalContextOf({ ...base, stack: ['Node.js'] })).toMatchObject({
      title: 'Backend engineer',
      category: 'ENGINEERING',
      language: 'en',
    });
  });
});

describe('job form in TECHNICAL_INTERVIEW mode', () => {
  it('keeps CHALLENGE untouched: no interview questions travel', () => {
    const values = toJobValues({ ...base, technicalInterviewQuestions: valid(2) });
    expect(values.evaluationMode).toBe('CHALLENGE');
    expect(values.technicalInterviewQuestions).toEqual([]);
    expect(values.technicalQuestions).toBe(2);
    expect(validateJobStep(base, 1).ok).toBe(true);
  });

  it('requires 3 to 8 valid questions in the evaluation step', () => {
    const technical: JobForm = { ...base, evaluationMode: 'TECHNICAL_INTERVIEW' };
    const empty = validateJobStep(technical, 1);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors.technicalInterviewQuestions).toEqual({ kind: 'invalid' });
    expect(
      validateJobStep({ ...technical, technicalInterviewQuestions: [...valid(5), row('no')] }, 1)
        .ok,
    ).toBe(false);
    expect(validateJobStep({ ...technical, technicalInterviewQuestions: valid(5) }, 1).ok).toBe(
      true,
    );
  });

  it('sends the questions, the 30/70 weights and no short behavioral questions', () => {
    const parsed = buildJobInput(
      { ...base, evaluationMode: 'TECHNICAL_INTERVIEW', technicalInterviewQuestions: valid(6) },
      'OPEN',
    );
    expect(parsed.success).toBe(true);
    expect(parsed.data?.technicalQuestions).toBe(0);
    expect(parsed.data?.technicalInterviewQuestions).toHaveLength(6);
    expect(parsed.data?.technicalInterviewWeights).toEqual({ behavioral: 30, technical: 70 });
    expect(buildJobInput({ ...base, evaluationMode: 'TECHNICAL_INTERVIEW' }, 'OPEN').success).toBe(
      false,
    );
  });
});

describe('candidate technical step', () => {
  const status = (
    extra: Partial<TechnicalInterviewCandidateStatus>,
  ): TechnicalInterviewCandidateStatus => ({
    state: 'READY',
    persona: { name: 'Diego', role: 'DEFENSE', avatarUrl: null },
    questionCount: 6,
    targetMinutes: 25,
    maxSeconds: 1680,
    roundStatus: null,
    reconnectsLeft: 2,
    ...extra,
  });

  it('maps the API state to what the candidate can do', () => {
    expect(technicalAction(status({ state: 'NOT_READY' }))).toBe('locked');
    expect(technicalAction(status({ state: 'READY' }))).toBe('start');
    expect(technicalAction(status({ state: 'IN_PROGRESS', reconnectsLeft: 1 }))).toBe('reconnect');
    expect(technicalAction(status({ state: 'IN_PROGRESS', reconnectsLeft: 0 }))).toBe('contact');
    expect(technicalAction(status({ state: 'COMPLETED' }))).toBe('done');
    expect(canEnterTechnical('start')).toBe(true);
    expect(canEnterTechnical('done')).toBe(false);
  });

  it('only asks for the status once the behavioral round is over', () => {
    expect(technicalActionFromInterview('CONSENTED', false)).toBe('locked');
    expect(technicalActionFromInterview('BEHAVIORAL', false)).toBe('locked');
    expect(technicalActionFromInterview('BEHAVIORAL', true)).toBeNull();
    expect(technicalActionFromInterview('TECHNICAL', true)).toBeNull();
    expect(technicalActionFromInterview('EVALUATING', true)).toBe('done');
    expect(technicalActionFromInterview('COMPLETED', true)).toBe('done');
  });

  it('decides recovery after a drop like the other voice rounds', () => {
    expect(technicalRecovery(status({ state: 'COMPLETED' }))).toBe('finished');
    expect(technicalRecovery(status({ state: 'IN_PROGRESS', roundStatus: null }))).toBe(
      'reconnect',
    );
    expect(
      technicalRecovery(
        status({ state: 'IN_PROGRESS', roundStatus: 'IN_PROGRESS', reconnectsLeft: 0 }),
      ),
    ).toBe('contact');
  });
});
