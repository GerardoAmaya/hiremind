import { describe, expect, it } from 'vitest';
import { voiceCompleteRequestSchema, voiceRedeemResponseSchema } from './behavioral.js';
import {
  defenseBankOutputSchema,
  defenseEvaluationSchema,
  defenseModeForTemplate,
  defensePersonaKindFor,
  defenseScore,
  type DefenseEvaluation,
} from './defense.js';
import {
  defenseFilePathSchema,
  defenseHighlightInputSchema,
  showCodeArgsSchema,
  showEvidenceArgsSchema,
} from './defense-protocol.js';
import { serverMessageSchema } from './voice-protocol.js';

const dim = (score: number | null) => ({ score, rationale: 'r', evidence: [] });

function evaluation(questions: DefenseEvaluation['questions']): DefenseEvaluation {
  return { questions, strengths: [], concerns: [], summary: 's', recommendation: 'mixed' };
}

describe('defense personas and modes', () => {
  it('maps each category to the persona the plan asks for', () => {
    expect(defensePersonaKindFor('ENGINEERING')).toBe('tech_lead');
    expect(defensePersonaKindFor('QA')).toBe('tech_lead');
    expect(defensePersonaKindFor('ACCOUNTING')).toBe('cfo');
    expect(defensePersonaKindFor('AUDIT')).toBe('control_owner');
    expect(defensePersonaKindFor('PRODUCT')).toBe('stakeholder');
    expect(defensePersonaKindFor('HR')).toBe('hr_counterpart');
  });

  it('uses the code editor for CODE/QA and the submission for DELIVERABLE/CASE', () => {
    expect(['API', 'FULLSTACK', 'QA'].map((t) => defenseModeForTemplate(t as 'API'))).toEqual([
      'code',
      'code',
      'code',
    ]);
    expect(
      ['PRODUCT', 'HR', 'ACCOUNTING', 'AUDIT'].map((t) => defenseModeForTemplate(t as 'HR')),
    ).toEqual(['evidence', 'evidence', 'evidence', 'evidence']);
  });
});

describe('show_code / show_evidence arguments (whitelist)', () => {
  const ok = { questionId: 'q1', path: 'src/routes/tasks.ts', startLine: 10, endLine: 20 };

  it('accepts a sane range', () => {
    expect(showCodeArgsSchema.parse(ok)).toEqual(ok);
  });

  it('rejects traversal, absolute paths, odd characters and extra fields', () => {
    for (const path of ['../etc/passwd', '/src/a.ts', 'src/../a.ts', 'src/a b.ts', 'src\\a.ts']) {
      expect(showCodeArgsSchema.safeParse({ ...ok, path }).success).toBe(false);
    }
    expect(showCodeArgsSchema.safeParse({ ...ok, url: 'http://x' }).success).toBe(false);
    expect(defenseFilePathSchema.safeParse('a'.repeat(201)).success).toBe(false);
  });

  it('rejects inverted or too long ranges and unknown question ids', () => {
    expect(showCodeArgsSchema.safeParse({ ...ok, startLine: 20, endLine: 10 }).success).toBe(false);
    expect(showCodeArgsSchema.safeParse({ ...ok, startLine: 1, endLine: 41 }).success).toBe(false);
    expect(showCodeArgsSchema.safeParse({ ...ok, startLine: 0 }).success).toBe(false);
    expect(showCodeArgsSchema.safeParse({ ...ok, questionId: 'q9' }).success).toBe(false);
    expect(showEvidenceArgsSchema.safeParse({ questionId: 'q2', ref: 'Story 1' }).success).toBe(
      false,
    );
    expect(showEvidenceArgsSchema.parse({ questionId: 'q2', ref: 'story-1' }).ref).toBe('story-1');
  });

  it('highlight inputs carry a session-relative time and the same limits', () => {
    expect(defenseHighlightInputSchema.parse({ kind: 'code', ...ok, atMs: 1200 }).atMs).toBe(1200);
    expect(
      defenseHighlightInputSchema.safeParse({ kind: 'code', ...ok, endLine: 60, atMs: 0 }).success,
    ).toBe(false);
  });
});

describe('voice protocol additions (additive)', () => {
  it('serverMessageSchema carries show_code and show_evidence events', () => {
    expect(
      serverMessageSchema.parse({
        type: 'show_code',
        questionId: 'q1',
        path: 'src/app.ts',
        startLine: 3,
        endLine: 9,
        atMs: 5000,
      }).type,
    ).toBe('show_code');
    expect(
      serverMessageSchema.parse({ type: 'show_evidence', questionId: 'q3', ref: 'mvp', atMs: 1 })
        .type,
    ).toBe('show_evidence');
  });

  it('redeem and complete keep accepting F3 payloads and accept the defense extras', () => {
    const base = {
      voiceSessionId: '11111111-1111-4111-8111-111111111111',
      organizationId: '22222222-2222-4222-8222-222222222222',
      interviewId: '33333333-3333-4333-8333-333333333333',
      roundId: '44444444-4444-4444-8444-444444444444',
      language: 'es',
      systemPrompt: 'p',
      promptRef: 'behavioral-interviewer@3',
      voiceName: 'Kore',
      maxSeconds: 900,
      recordingKey: 'k',
      resumed: false,
    };
    expect(voiceRedeemResponseSchema.parse(base).roundType).toBeUndefined();
    const defense = voiceRedeemResponseSchema.parse({
      ...base,
      roundType: 'DEFENSE',
      defense: {
        mode: 'code',
        questions: [
          { id: 'q1', anchor: { kind: 'code', path: 'src/a.ts', startLine: 1, endLine: 5 } },
        ],
        files: [{ path: 'src/a.ts', lines: 40 }],
        refs: [],
      },
    });
    expect(defense.defense?.questions).toHaveLength(1);

    const complete = {
      endReason: 'completed',
      durationMs: 1000,
      provider: 'gemini-live',
      model: 'm',
      latency: { p50Ms: null, p95Ms: null, samples: 0 },
      segments: [],
      recording: null,
    };
    expect(voiceCompleteRequestSchema.parse(complete).highlights).toBeUndefined();
    expect(
      voiceCompleteRequestSchema.parse({
        ...complete,
        highlights: [{ kind: 'evidence', questionId: 'q1', ref: 'mvp', atMs: 10 }],
      }).highlights,
    ).toHaveLength(1);
  });
});

describe('defense bank output', () => {
  it('requires at least 3 questions with anchors, key points and at most 2 follow-ups', () => {
    const q = {
      kind: 'decision',
      question: 'Why did you validate here?',
      anchor: { kind: 'code', path: 'src/a.ts', startLine: 1, endLine: 3, quote: 'const x' },
      keyPoints: ['input validation'],
      followUps: ['What if it is empty?'],
      rationale: 'The review flagged it.',
    };
    expect(defenseBankOutputSchema.safeParse({ questions: [q, q] }).success).toBe(false);
    expect(defenseBankOutputSchema.safeParse({ questions: [q, q, q] }).success).toBe(true);
    expect(
      defenseBankOutputSchema.safeParse({
        questions: [q, q, { ...q, followUps: ['a follow', 'b follow', 'c follow'] }],
      }).success,
    ).toBe(false);
  });
});

describe('defenseScore', () => {
  const question = (overrides: Partial<DefenseEvaluation['questions'][number]> = {}) => ({
    questionId: 'q1',
    asked: true,
    honestUnknown: false,
    keyPoints: [
      { index: 0, covered: true, evidence: [] },
      { index: 1, covered: false, evidence: [] },
    ],
    understanding: dim(5),
    communication: dim(3),
    coherence: dim(null),
    summary: 's',
    ...overrides,
  });

  it('averages coverage and the scored dimensions per asked question', () => {
    // (50 + 100 + 60) / 3 = 70 (las dimensiones se leen sobre 5: 3 de 5 = 60)
    expect(defenseScore(evaluation([question()]))).toBe(70);
  });

  it('ignores questions that were not asked and returns null without any part', () => {
    expect(defenseScore(evaluation([question({ asked: false })]))).toBeNull();
    expect(
      defenseScore(
        evaluation([
          question({
            keyPoints: [],
            understanding: dim(null),
            communication: dim(null),
            coherence: dim(null),
          }),
        ]),
      ),
    ).toBeNull();
  });

  it('the evaluation schema needs 1 to 3 questions', () => {
    expect(defenseEvaluationSchema.safeParse(evaluation([])).success).toBe(false);
    expect(defenseEvaluationSchema.safeParse(evaluation([question()])).success).toBe(true);
  });
});
