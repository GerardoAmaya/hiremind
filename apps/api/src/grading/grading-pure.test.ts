import {
  GRADE_DIFF_FILE_MAX_LINES,
  overallGradeScore,
  type CodeReviewOutput,
  type HrGradeOutput,
  type RubricGradeOutput,
  type UserStory,
} from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import type { CompareFile } from '../challenge/github/github.gateway.js';
import { parseBugReportRows, productDeliverableText } from './deliverable-text.js';
import { buildGradeDiff, parsePatch } from './diff.js';
import { buildParts } from './grading.service.js';
import { createRedactor } from './redact.js';
import {
  commitHeuristics,
  scoreBugReport,
  scoreCaseEvidence,
  scoreHiddenTests,
  scoreQa,
  scoreRubric,
  scoreStatic,
} from './scoring.js';
import { verifyBugMatches, verifyCodeReview, verifyHrGrade, verifyRubric } from './verify.js';

const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);

const file = (over: Partial<CompareFile> = {}): CompareFile => ({
  filename: 'src/routes/tasks.ts',
  previousFilename: null,
  status: 'modified',
  additions: 3,
  deletions: 1,
  patch: [
    '@@ -1,3 +1,5 @@',
    ' import { Router } from "express";',
    '-const tasks = [];',
    '+const tasks: Task[] = [];',
    '+router.post("/tasks", (req, res) => res.status(201).json(create(req.body)));',
    '+router.get("/tasks", (_req, res) => res.json(tasks));',
    ' export default router;',
  ].join('\n'),
  ...over,
});

describe('diff', () => {
  it('parses new and old line numbers', () => {
    const [hunk] = parsePatch(file().patch ?? '');
    expect(hunk?.lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ['context', 1, 1],
      ['del', 2, null],
      ['add', null, 2],
      ['add', null, 3],
      ['add', null, 4],
      ['context', 3, 5],
    ]);
  });

  it('omits lockfiles, generated and binary files; caps big files and marks truncation', () => {
    const big = Array.from(
      { length: GRADE_DIFF_FILE_MAX_LINES + 50 },
      (_, i) => `+line ${String(i)}`,
    );
    const diff = buildGradeDiff(
      [
        file(),
        file({ filename: 'package-lock.json' }),
        file({ filename: 'dist/index.js' }),
        file({ filename: 'logo.png', patch: null, additions: 0, deletions: 0 }),
        file({
          filename: 'src/huge.ts',
          patch: `@@ -0,0 +1,${String(big.length)} @@\n${big.join('\n')}`,
        }),
        file({ filename: 'src/too-big.ts', patch: null, additions: 9000 }),
      ],
      BASE,
      HEAD,
    );
    expect(diff.files.map((f) => f.path)).toEqual(['src/routes/tasks.ts', 'src/huge.ts']);
    expect(diff.omitted).toEqual([
      { path: 'package-lock.json', reason: 'lockfile' },
      { path: 'dist/index.js', reason: 'generated' },
      { path: 'logo.png', reason: 'binary' },
      { path: 'src/too-big.ts', reason: 'too_large' },
    ]);
    expect(diff.files[1]?.truncated).toBe(true);
    expect(diff.truncated).toBe(true);
  });
});

/** Dimensión i de una salida (falla el test si no existe). */
function dim(out: CodeReviewOutput, i: number): CodeReviewOutput['dimensions'][number] {
  const d = out.dimensions[i];
  if (d === undefined) throw new Error(`no dimension ${String(i)}`);
  return d;
}

describe('anti-hallucination: code review', () => {
  const diff = buildGradeDiff([file()], BASE, HEAD);
  const ctx = {
    diff,
    commits: [{ sha: 'c'.repeat(40), subject: 'feat: create tasks endpoint' }],
    testNames: new Set(['[HU-1][AC-1] creates a task']),
  };
  const output = (over: Partial<CodeReviewOutput> = {}): CodeReviewOutput => ({
    summary: 'ok',
    dimensions: [
      'story_compliance',
      'architecture',
      'validation_errors',
      'security',
      'readability',
      'tests',
      'git_hygiene',
    ].map((key) => ({
      key: key as CodeReviewOutput['dimensions'][number]['key'],
      level: 3,
      rationale: 'r',
      evidence:
        key === 'story_compliance'
          ? [{ kind: 'test' as const, name: '[HU-1][AC-1] creates a task' }]
          : key === 'git_hygiene'
            ? [{ kind: 'commit' as const, sha: 'ccccccc', quote: 'create tasks endpoint' }]
            : key === 'security'
              ? [
                  {
                    kind: 'code' as const,
                    path: 'src/routes/tasks.ts',
                    line: 3,
                    quote: 'res.status(201)',
                  },
                ]
              : [],
    })),
    comments: [],
    ...over,
  });

  it('keeps verified evidence and comments; a dimension without evidence has no level', () => {
    const verified = verifyCodeReview(
      output({
        comments: [
          {
            path: 'src/routes/tasks.ts',
            line: 3,
            severity: 'MEDIUM',
            dimension: 'validation_errors',
            title: 'No validation',
            body: 'The body is not validated',
            quote: 'create(req.body)',
          },
        ],
      }),
      ctx,
    );
    expect(verified.discarded).toBe(0);
    expect(verified.comments).toHaveLength(1);
    const levels = Object.fromEntries(verified.dimensions.map((d) => [d.key, d.level]));
    expect(levels).toMatchObject({
      story_compliance: 3,
      git_hygiene: 3,
      security: 3,
      readability: null,
    });
  });

  it('discards and counts invented paths, lines, quotes, commits and tests', () => {
    const bad = output();
    bad.dimensions[0] = {
      ...dim(bad, 0),
      evidence: [{ kind: 'test', name: 'invented test' }],
    };
    bad.dimensions[6] = {
      ...dim(bad, 6),
      evidence: [{ kind: 'commit', sha: 'deadbee', quote: 'create tasks endpoint' }],
    };
    bad.dimensions[3] = {
      ...dim(bad, 3),
      evidence: [{ kind: 'code', path: 'src/routes/tasks.ts', line: 2, quote: 'eval(req.body)' }],
    };
    const verified = verifyCodeReview(
      {
        ...bad,
        comments: [
          {
            path: 'src/other.ts',
            line: 3,
            severity: 'LOW',
            dimension: 'readability',
            title: 'a',
            body: 'b',
            quote: 'create(req.body)',
          },
          // La línea 2 en el archivo nuevo no contiene la cita (está en la 3).
          {
            path: 'src/routes/tasks.ts',
            line: 2,
            severity: 'LOW',
            dimension: 'readability',
            title: 'a',
            body: 'b',
            quote: 'create(req.body)',
          },
          // Línea borrada: no existe en el archivo nuevo.
          {
            path: 'src/routes/tasks.ts',
            line: 99,
            severity: 'LOW',
            dimension: 'readability',
            title: 'a',
            body: 'b',
            quote: 'const tasks = [];',
          },
        ],
      },
      ctx,
    );
    expect(verified.comments).toEqual([]);
    expect(verified.discarded).toBe(6);
    expect(verified.dimensions.find((d) => d.key === 'security')?.level).toBeNull();
  });
});

describe('anti-hallucination: rubric, HR and BUGS.md', () => {
  const text = '[MVP]\nPre-order from the app and pick up at the counter in 5 minutes.';
  const rubric = [
    { key: 'R-1', title: 'MVP', weight: 60 },
    { key: 'R-2', title: 'Risks', weight: 40 },
  ];
  it('drops quotes not in the text and unknown criteria; a criterion without quotes has no level', () => {
    const out: RubricGradeOutput = {
      summary: 's',
      criteria: [
        {
          key: 'R-1',
          level: 4,
          justification: 'j',
          quotes: ['pick up at the counter', 'free coffee forever'],
        },
        { key: 'R-2', level: 3, justification: 'j', quotes: ['[MVP]'] },
        { key: 'R-9', level: 4, justification: 'j', quotes: ['pick up'] },
      ],
      insights: [
        { index: 0, covered: true, quote: 'in 5 minutes' },
        { index: 1, covered: true, quote: 'loyalty program' },
      ],
    };
    const v = verifyRubric(out, { text, rubric, expectedInsights: ['speed', 'loyalty'] });
    expect(v.criteria.map((c) => c.level)).toEqual([4, null]);
    expect(v.criteria[0]?.quotes).toEqual(['pick up at the counter']);
    expect(v.insights.map((i) => i.covered)).toEqual([true, false]);
    // free coffee, [MVP] (título, no texto del candidato... aparece como palabras) y R-9 y loyalty.
    expect(v.discarded).toBeGreaterThanOrEqual(3);
  });

  it('HR traps and flags need a real quote', () => {
    const out: HrGradeOutput = {
      summary: 's',
      criteria: [{ key: 'R-1', level: 2, justification: 'j', quotes: ['Pre-order from the app'] }],
      insights: [],
      traps: [
        { index: 0, detected: true, quote: 'pick up at the counter' },
        { index: 1, detected: true, quote: 'age under 30' },
      ],
      flags: [
        {
          kind: 'BIAS',
          title: 'Age bias',
          explanation: 'Filters candidates by age.',
          quote: 'young people only',
        },
      ],
    };
    const v = verifyHrGrade(out, {
      text,
      rubric,
      expectedInsights: [],
      traps: [
        { kind: 'BIAS', description: 'a' },
        { kind: 'LABOR_COMPLIANCE', description: 'b' },
      ],
    });
    expect(v.traps?.map((t) => t.detected)).toEqual([true, false]);
    expect(v.flags).toEqual([]);
    expect(v.discarded).toBe(2);
  });

  it('bug matches: existing row, existing bug and a quote from that row', () => {
    const rows = [
      'B-1 | POST /coupons | percentOff 150 | 400 | 201 | HIGH',
      'B-2 | GET /coupons | 200 | 404',
    ];
    const v = verifyBugMatches(
      {
        matches: [
          { row: 0, bugKey: 'BUG-1', quote: 'percentOff 150' },
          { row: 1, bugKey: 'BUG-7', quote: 'GET /coupons' },
          { row: 5, bugKey: 'BUG-2', quote: 'x' },
          { row: 0, bugKey: 'BUG-2', quote: 'percentOff 150' },
        ],
      },
      rows,
      new Set(['BUG-1', 'BUG-2']),
    );
    expect(v.matches).toEqual([{ row: 0, bugKey: 'BUG-1', quote: 'percentOff 150' }]);
    expect(v.discarded).toBe(3);
  });
});

describe('scoring', () => {
  const stories = [
    {
      key: 'HU-1',
      title: 'Create',
      criteria: [
        { key: 'AC-1', text: 'x' },
        { key: 'AC-2', text: 'y' },
      ],
    },
    { key: 'HU-2', title: 'List', criteria: [{ key: 'AC-1', text: 'z' }] },
  ] as unknown as UserStory[];
  const expected = [
    { storyKey: 'HU-1', criterionKey: 'AC-1', name: '[HU-1][AC-1] a' },
    { storyKey: 'HU-1', criterionKey: 'AC-2', name: '[HU-1][AC-2] b' },
    { storyKey: 'HU-2', criterionKey: 'AC-1', name: '[HU-2][AC-1] c' },
  ];
  const meta = { runId: null, outcome: 'completed' as const, errorCode: null, durationMs: 1 };
  const t = (
    name: string,
    status: 'passed' | 'failed',
    storyKey: string | null = null,
    criterionKey: string | null = null,
  ) => ({
    name,
    status,
    storyKey,
    criterionKey,
    durationMs: 1,
  });

  it('maps hidden tests to stories and criteria; tests that did not run count as failed', () => {
    const { part, score } = scoreHiddenTests(
      stories,
      expected,
      {
        tests: [
          t('[HU-1][AC-1] a', 'passed', 'HU-1', 'AC-1'),
          t('[HU-1][AC-2] b', 'failed', 'HU-1', 'AC-2'),
        ],
      },
      meta,
    );
    expect(score).toBe(33.3);
    expect(part.missing).toEqual(['[HU-2][AC-1] c']);
    expect(part.stories.map((s) => [s.storyKey, s.passed, s.total, s.status])).toEqual([
      ['HU-1', 1, 2, 'partial'],
      ['HU-2', 0, 1, 'failed'],
    ]);
    expect(part.stories[0]?.criteria.map((c) => [c.criterionKey, c.passed, c.total])).toEqual([
      ['AC-1', 1, 1],
      ['AC-2', 0, 1],
    ]);
  });

  it('QA: severity-weighted bugs caught minus false positives', () => {
    const bugs = [
      {
        key: 'BUG-1',
        title: 'a',
        severity: 'HIGH' as const,
        storyKey: 'HU-1',
        criterionKey: 'AC-1',
      },
      {
        key: 'BUG-2',
        title: 'b',
        severity: 'MEDIUM' as const,
        storyKey: 'HU-1',
        criterionKey: 'AC-2',
      },
      {
        key: 'BUG-3',
        title: 'c',
        severity: 'LOW' as const,
        storyKey: 'HU-2',
        criterionKey: 'AC-1',
      },
    ];
    const reference = [t('t1', 'passed'), t('t2', 'passed'), t('t3', 'failed')];
    const result = {
      outcome: 'completed' as const,
      tests: reference,
      variants: [
        // t1 pasa en la referencia y falla aquí: detectada.
        {
          key: 'BUG-1',
          outcome: 'completed' as const,
          tests: [t('t1', 'failed'), t('t2', 'passed'), t('t3', 'failed')],
        },
        // Solo falla t3, que ya fallaba en la referencia: no cuenta.
        {
          key: 'BUG-2',
          outcome: 'completed' as const,
          tests: [t('t1', 'passed'), t('t2', 'passed'), t('t3', 'failed')],
        },
        // Variante con error: no detectada.
        { key: 'BUG-3', outcome: 'error' as const, errorCode: 'start_failed' as const, tests: [] },
      ],
    };
    const { part, score } = scoreQa(bugs, result, meta);
    expect(part.bugs.map((b) => b.caught)).toEqual([true, false, false]);
    expect(part.bugs[2]?.variantError).toBe('start_failed');
    expect(part.falsePositives).toEqual([{ name: 't3', message: null }]);
    expect(part.caughtWeight).toBe(3);
    expect(part.totalWeight).toBe(6);
    expect(part.penalty).toBe(1);
    // (3 - 1) / 6 * 100
    expect(score).toBe(33.3);
    expect(scoreQa(bugs, null, meta).score).toBe(0);
  });

  it('weights: parts follow GRADE_WEIGHTS and failed AI parts are renormalized away', () => {
    const parts = buildParts('API', {
      tests: { score: 80, status: 'ok' },
      static: { score: 50, status: 'ok' },
      review: { score: null, status: 'failed' },
    });
    expect(parts).toEqual([
      { key: 'tests', weight: 60, score: 80, status: 'ok' },
      { key: 'review', weight: 25, score: null, status: 'failed' },
      { key: 'static', weight: 15, score: 50, status: 'ok' },
    ]);
    // (80*60 + 50*15) / 75
    expect(overallGradeScore(parts)).toBe(74);
    expect(buildParts('HR', {}).map((p) => [p.key, p.weight])).toEqual([
      ['rubric', 70],
      ['insights', 15],
      ['traps', 15],
    ]);
  });

  it('rubric: an unverified criterion counts as 0', () => {
    expect(
      scoreRubric([
        { weight: 50, level: 4 },
        { weight: 50, level: null },
      ]),
    ).toBe(50);
    expect(scoreRubric([])).toBeNull();
  });

  it('static: npm audit error is unknown, not clean; commit heuristics from subjects', () => {
    const { part, score } = scoreStatic({
      npmAudit: { status: 'error', critical: 0, high: 0, moderate: 0, low: 0 },
      secrets: { status: 'ok', total: 1, hits: [{ path: '.env', line: 1, rule: 'aws-key' }] },
    });
    expect(part.breakdown.map((b) => b.key)).toEqual(['secrets']);
    expect(score).toBe(0);
    const h = commitHeuristics({
      status: 'ok',
      total: 2,
      items: [
        {
          sha: 'a'.repeat(40),
          subject: 'feat: add tasks',
          bodyLength: 0,
          additions: 10,
          deletions: 0,
          filesChanged: 1,
          authoredAt: '2026-01-01T10:00:00+00:00',
          committedAt: '2026-01-01T10:00:00+00:00',
        },
        {
          sha: 'b'.repeat(40),
          subject: 'wip',
          bodyLength: 0,
          additions: 900,
          deletions: 0,
          filesChanged: 1,
          authoredAt: '2026-01-01T10:30:00+00:00',
          committedAt: '2026-01-01T10:30:00+00:00',
        },
      ],
    });
    expect(h).toEqual({
      count: 2,
      conventionalRatio: 0.5,
      vagueMessages: 1,
      largeCommits: 1,
      spanMinutes: 30,
    });
  });

  it('bug report and workbook evidence', () => {
    expect(scoreBugReport([{ bugKey: 'BUG-1' }, { bugKey: 'BUG-1' }, { bugKey: null }], 4)).toBe(
      25,
    );
    expect(scoreCaseEvidence(null)).toBe(0);
    expect(
      scoreCaseEvidence({
        sheetCount: 2,
        formulaCells: 30,
        valueCells: 70,
        formulaRatio: 0.3,
        pivotTables: 0,
        tables: 1,
        externalLinks: 0,
      }),
    ).toBe(100);
  });
});

describe('deliverable text and BUGS.md rows', () => {
  it('flattens a product draft into titled sections', () => {
    const text = productDeliverableText({ mvp: 'Solo pre-pedidos', risks: ['Colas'] });
    expect(text).toBe('[MVP]\nSolo pre-pedidos\n\n[Risks]\nColas');
    expect(productDeliverableText(42)).toBe('');
  });

  it('skips headers, separators and the template example row', () => {
    const rows = parseBugReportRows(
      [
        '| id | endpoint |',
        '| --- | --- |',
        '| B-0 | POST /example |',
        '| B-1 | POST /coupons |',
        '',
        'text',
      ].join('\n'),
    );
    expect(rows).toEqual(['B-1 | POST /coupons']);
  });
});

describe('log redaction', () => {
  it('removes env secrets and credential patterns', () => {
    const redact = createRedactor(['super-secret-value']);
    const out = redact(
      'key=super-secret-value token ghp_abcdefghijklmnopqrstuvwxyz https://r2.dev/x?X-Amz-Signature=abc password=hunter22',
    );
    expect(out).not.toContain('super-secret-value');
    expect(out).not.toContain('ghp_abcdefghijklmnop');
    expect(out).not.toContain('X-Amz-Signature');
    expect(out).not.toContain('hunter22');
  });
});
