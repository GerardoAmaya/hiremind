import {
  DEFENSE_SNAPSHOT_FILE_MAX_BYTES,
  DEFENSE_SNAPSHOT_MAX_FILES,
  defenseEvaluationSchema,
  defenseScore,
  type DefenseBankOutput,
  type DefenseEvaluation,
} from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { capFile, capTotal, pathsToFetch, selectedQuestions, verifyBank } from './anchors.js';
import { verifyDefenseEvaluation } from './defense-evidence.js';
import { submissionSections } from './defense-sections.js';
import { isAllowedHighlight, redeemWhitelist } from './defense.service.js';

const FILE = [
  "import { Router } from 'express';",
  'const router = Router();',
  "router.post('/coupons', (req, res) => {",
  '  const code = String(req.body.code).trim().toUpperCase();',
  '  if (!code) return res.status(400).json({ error: "missing_code" });',
  '  return res.status(201).json(applyCoupon(code));',
  '});',
  'export default router;',
  '',
].join('\n');

const files = new Map([['src/coupons.ts', capFile('src/coupons.ts', FILE)]]);

type BankQuestion = DefenseBankOutput['questions'][number];

function codeQ(
  kind: BankQuestion['kind'],
  anchor: { path: string; startLine: number; endLine: number; quote: string },
): BankQuestion {
  return {
    kind,
    question: `Why did you write this ${kind} part like that?`,
    anchor: { kind: 'code', ...anchor },
    keyPoints: ['Explains the trade-off'],
    followUps: ['Any alternative?'],
    rationale: 'Worth asking about this line.',
  };
}

describe('defense anchors (anti-hallucination)', () => {
  it('keeps verified code anchors, discards invented files, ranges, quotes and duplicates', () => {
    const output: DefenseBankOutput = {
      questions: [
        codeQ('decision', {
          path: 'src/coupons.ts',
          startLine: 4,
          endLine: 5,
          quote: 'String(req.body.code).trim()',
        }),
        codeQ('scenario', {
          path: 'src/invented.ts',
          startLine: 1,
          endLine: 2,
          quote: 'db.query(sql)',
        }),
        codeQ('scenario', {
          path: 'src/coupons.ts',
          startLine: 7,
          endLine: 30,
          quote: 'export default router',
        }),
        codeQ('missing', {
          path: 'src/coupons.ts',
          startLine: 1,
          endLine: 2,
          quote: 'applyCoupon(code)',
        }),
        codeQ('decision', {
          path: 'src/coupons.ts',
          startLine: 4,
          endLine: 5,
          quote: 'toUpperCase()',
        }),
        codeQ('scenario', {
          path: 'src/coupons.ts',
          startLine: 6,
          endLine: 6,
          quote: 'res.status(201).json(applyCoupon(code))',
        }),
        codeQ('missing', {
          path: 'src/coupons.ts',
          startLine: 5,
          endLine: 5,
          quote: '"missing_code"',
        }),
      ],
    };
    const bank = verifyBank(output, { mode: 'code', files, sections: [] });
    expect(bank.questions.map((q) => [q.id, q.status, q.discardReason, q.order])).toEqual([
      ['q1', 'selected', null, 1],
      ['q2', 'discarded', 'file_not_found', null],
      ['q3', 'discarded', 'range_not_found', null],
      ['q4', 'discarded', 'quote_not_found', null],
      ['q5', 'discarded', 'duplicate', null],
      ['q6', 'selected', null, 2],
      ['q7', 'selected', null, 3],
    ]);
    expect(bank.discarded).toBe(4);
    expect(bank.usedPaths).toEqual(['src/coupons.ts']);
    const first = bank.questions[0];
    expect(first?.anchor.kind === 'code' ? first.anchor.excerpt : '').toContain('toUpperCase');
    // Las descartadas no muestran fragmento real.
    expect(bank.questions[1]?.anchor.excerpt).toBe('');
    expect(selectedQuestions(bank.questions).map((q) => q.kind)).toEqual([
      'decision',
      'scenario',
      'missing',
    ]);
  });

  it('fills missing kinds with the remaining verified questions in order', () => {
    const output: DefenseBankOutput = {
      questions: [
        codeQ('scenario', {
          path: 'src/coupons.ts',
          startLine: 6,
          endLine: 6,
          quote: 'applyCoupon(code)',
        }),
        codeQ('scenario', { path: 'src/coupons.ts', startLine: 4, endLine: 4, quote: 'trim()' }),
        codeQ('scenario', { path: 'src/coupons.ts', startLine: 2, endLine: 2, quote: 'Router()' }),
      ],
    };
    const bank = verifyBank(output, { mode: 'code', files, sections: [] });
    expect(selectedQuestions(bank.questions).map((q) => q.id)).toEqual(['q1', 'q2', 'q3']);
  });

  it('rejects anchors of the other mode and verifies evidence quotes by whole words', () => {
    const sections = [{ ref: 'mvp', label: 'MVP', text: 'Pedidos por app en 4 tiendas piloto.' }];
    const evidence = (ref: string, quote: string): BankQuestion => ({
      kind: 'decision',
      question: 'Why this MVP and not a bigger one?',
      anchor: { kind: 'evidence', ref, quote },
      keyPoints: ['Scope'],
      followUps: [],
      rationale: 'Scope decision worth defending.',
    });
    const bank = verifyBank(
      {
        questions: [
          evidence('mvp', 'pedidos por APP en 4 tiendas'),
          evidence('mvp', 'pedidos por ap'),
          evidence('risks', 'tiendas piloto'),
          codeQ('missing', { path: 'src/coupons.ts', startLine: 1, endLine: 1, quote: 'Router' }),
        ],
      },
      { mode: 'evidence', files, sections },
    );
    expect(bank.questions.map((q) => q.discardReason)).toEqual([
      null,
      'quote_not_found',
      'section_not_found',
      'file_not_found',
    ]);
    expect(bank.questions[0]?.anchor).toMatchObject({ label: 'MVP' });
  });

  it('caps snapshot files per file, per total and per count', () => {
    const big = capFile('a.ts', `${'x'.repeat(100)}\n`.repeat(1_000));
    expect(big.truncated).toBe(true);
    expect(big.bytes).toBeLessThanOrEqual(DEFENSE_SNAPSHOT_FILE_MAX_BYTES);
    expect(big.content.endsWith('\n')).toBe(true);
    expect(capTotal([big, big, big, big, big]).filter((f) => f !== null)).toHaveLength(4);
    const many: DefenseBankOutput = {
      questions: Array.from({ length: 8 }, (_, i) =>
        codeQ('decision', { path: `f${String(i)}.ts`, startLine: 1, endLine: 1, quote: 'abc' }),
      ),
    };
    expect(pathsToFetch(many).length).toBeLessThanOrEqual(DEFENSE_SNAPSHOT_MAX_FILES);
  });
});

describe('defense highlight whitelist (API revalidation)', () => {
  const output: DefenseBankOutput = {
    questions: [
      codeQ('decision', { path: 'src/coupons.ts', startLine: 3, endLine: 6, quote: 'trim()' }),
      codeQ('scenario', { path: 'src/coupons.ts', startLine: 6, endLine: 6, quote: 'applyCoupon' }),
      codeQ('missing', { path: 'src/coupons.ts', startLine: 5, endLine: 5, quote: 'missing_code' }),
    ],
  };
  const selected = selectedQuestions(
    verifyBank(output, { mode: 'code', files, sections: [] }).questions,
  );
  const whitelist = redeemWhitelist('code', selected, [{ path: 'src/coupons.ts', lines: 8 }], []);

  it('accepts ranges inside the anchor and rejects everything else', () => {
    const base = { kind: 'code' as const, questionId: 'q1', path: 'src/coupons.ts', atMs: 10 };
    expect(isAllowedHighlight({ ...base, startLine: 4, endLine: 5 }, whitelist)).toBe(true);
    expect(isAllowedHighlight({ ...base, startLine: 1, endLine: 5 }, whitelist)).toBe(false);
    expect(
      isAllowedHighlight({ ...base, questionId: 'q8', startLine: 4, endLine: 5 }, whitelist),
    ).toBe(false);
    expect(
      isAllowedHighlight({ ...base, path: 'src/other.ts', startLine: 1, endLine: 1 }, whitelist),
    ).toBe(false);
    expect(
      isAllowedHighlight({ kind: 'evidence', questionId: 'q1', ref: 'mvp', atMs: 1 }, whitelist),
    ).toBe(false);
  });
});

describe('defense evaluation verification', () => {
  const segments = [
    { speaker: 'interviewer' as const, text: '¿Por qué validaste el código así?', startMs: 0 },
    {
      speaker: 'candidate' as const,
      text: 'Normalicé el código con trim y mayúsculas para evitar duplicados.',
      startMs: 4_000,
    },
    {
      speaker: 'interviewer' as const,
      text: '¿Y si llegan mil pedidos por segundo?',
      startMs: 9_000,
    },
    {
      speaker: 'candidate' as const,
      text: 'Honestamente no sé, tendría que medirlo antes.',
      startMs: 12_500,
    },
  ];
  const dim = (score: number, evidence: { segmentIndex: number; quote: string }[]) => ({
    score,
    rationale: 'r',
    evidence,
  });

  it('keeps verbatim candidate quotes with startMs, drops invented ones and their scores', () => {
    const evaluation: DefenseEvaluation = defenseEvaluationSchema.parse({
      questions: [
        {
          questionId: 'q1',
          asked: true,
          honestUnknown: false,
          keyPoints: [
            {
              index: 0,
              covered: true,
              evidence: [{ segmentIndex: 1, quote: 'normalicé el codigo con trim' }],
            },
            {
              index: 1,
              covered: true,
              evidence: [{ segmentIndex: 1, quote: 'usé un índice único' }],
            },
            { index: 4, covered: true, evidence: [] },
          ],
          understanding: dim(4, [{ segmentIndex: 1, quote: 'para evitar duplicados' }]),
          communication: dim(4, [{ segmentIndex: 0, quote: 'validaste el código' }]),
          coherence: dim(5, []),
          summary: 's',
        },
        {
          questionId: 'q2',
          asked: true,
          honestUnknown: true,
          keyPoints: [],
          understanding: dim(2, [{ segmentIndex: 3, quote: 'no sé' }]),
          communication: dim(3, [{ segmentIndex: 3, quote: 'tendría que medirlo' }]),
          coherence: dim(4, [{ segmentIndex: 3, quote: 'tendría que medirlo antes' }]),
          summary: 's',
        },
        {
          questionId: 'q7',
          asked: true,
          honestUnknown: false,
          keyPoints: [],
          understanding: dim(5, [{ segmentIndex: 1, quote: 'trim' }]),
          communication: dim(5, []),
          coherence: dim(5, []),
          summary: 'unknown question',
        },
      ],
      aiUsage: { summary: 'Used Copilot', evidence: [{ segmentIndex: 1, quote: 'copilot' }] },
      strengths: [],
      concerns: [],
      summary: 'ok',
      recommendation: 'yes',
    });
    const refs = [
      { id: 'q1', keyPoints: 2 },
      { id: 'q2', keyPoints: 1 },
      { id: 'q3', keyPoints: 1 },
    ];
    const { evaluation: verified, discarded } = verifyDefenseEvaluation(
      evaluation,
      segments,
      refs,
      {
        language: 'es',
        aiAllowed: false,
      },
    );
    const [q1, q2, q3] = verified.questions;
    expect(q1?.keyPoints).toEqual([
      {
        index: 0,
        covered: true,
        evidence: [{ segmentIndex: 1, quote: 'normalicé el codigo con trim', startMs: 4_000 }],
      },
      { index: 1, covered: false, evidence: [] },
    ]);
    expect(q1?.understanding.score).toBe(4);
    // Cita del entrevistador y dimensión sin evidencia: sin puntaje.
    expect(q1?.communication).toMatchObject({ score: null, evidence: [] });
    expect(q1?.coherence.score).toBeNull();
    // El "no sé" honesto conserva sus puntajes con evidencia real.
    expect(q2).toMatchObject({ honestUnknown: true, coherence: { score: 4 } });
    expect(q2?.coherence.evidence[0]?.startMs).toBe(12_500);
    // La pregunta que la IA no devolvió queda como no hecha; la desconocida se ignora.
    expect(q3).toMatchObject({ questionId: 'q3', asked: false });
    expect(verified.questions.map((q) => q.questionId)).toEqual(['q1', 'q2', 'q3']);
    // aiUsage fuera: la vacante no permitía IA.
    expect(verified.aiUsage).toBeUndefined();
    // Descartadas: índice único, cita del entrevistador, q7 (1) y aiUsage (1).
    expect(discarded).toBe(4);
    expect(defenseScore(verified)).not.toBeNull();
  });
});

describe('submission sections', () => {
  it('splits a PRODUCT deliverable into stable refs and ignores invalid content', () => {
    const sections = submissionSections('PRODUCT', {
      stories: [
        {
          title: 'Order ahead',
          narrative: 'As a customer I want to order ahead',
          criteria: [{ given: 'a logged user', when: 'pays', then: 'gets an order number' }],
          backlogRefs: ['B-1'],
        },
      ],
      mvp: 'Four pilot stores',
      risks: ['Payment provider limits'],
    });
    expect(sections.map((s) => s.ref)).toEqual(['story-1', 'mvp', 'risks']);
    expect(sections[0]?.text).toContain('Given a logged user When pays Then gets an order number');
    expect(submissionSections('PRODUCT', { stories: 'nope' })).toEqual([]);
    expect(submissionSections('API', {})).toEqual([]);
  });
});
