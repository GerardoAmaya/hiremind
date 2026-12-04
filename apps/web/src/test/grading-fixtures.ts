import type {
  CodeReviewComment,
  DiffFile,
  GradeProgress,
  GradeView,
  QaPart,
  RubricPart,
} from '@hiremind/shared';
import { UUID } from './challenge-fixtures';

/** Fixtures de F5 (calificación). Pasan gradeViewSchema: el cliente valida cada respuesta. */
export const INTERVIEW = UUID(300);
export const GRADE_PATH = (org: string) => `/orgs/${org}/interviews/${INTERVIEW}/grade`;

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const AT = '2026-12-03T10:00:00.000Z';

/** Texto hostil del candidato: debe verse literal y nunca ejecutarse. */
export const HOSTILE = '<script>window.__pwned = true</script>';
export const HOSTILE_IMG = '<img src=x onerror="window.__pwned=true">';

function lines(start: number, texts: string[], kinds: ('add' | 'context')[] = []) {
  return texts.map((text, i) => {
    const kind = kinds[i] ?? 'add';
    return { kind, oldLine: kind === 'context' ? start + i : null, newLine: start + i, text };
  });
}

export const diffFiles: DiffFile[] = [
  {
    path: 'src/orders/orders.controller.ts',
    previousPath: null,
    status: 'modified',
    additions: 9,
    deletions: 1,
    truncated: false,
    hunks: [
      {
        header: '@@ -1,4 +1,12 @@ export class OrdersController',
        oldStart: 1,
        oldLines: 4,
        newStart: 1,
        newLines: 12,
        lines: [
          ...lines(
            1,
            [
              "import { Controller, Get, Param } from '@nestjs/common';",
              '',
              '@Controller("orders")',
              'export class OrdersController {',
              '  constructor(private readonly service: OrdersService) {}',
              `  // ${HOSTILE}`,
              '  @Get(":id")',
              '  find(@Param("id") id: string) {',
              '    return this.service.findRaw(id);',
              '  }',
              '}',
              '',
            ],
            ['context', 'context', 'context', 'context'],
          ),
          { kind: 'del', oldLine: 5, newLine: null, text: '  // TODO' },
        ],
      },
    ],
  },
  {
    path: 'src/orders/orders.service.ts',
    previousPath: null,
    status: 'added',
    additions: 10,
    deletions: 0,
    truncated: false,
    hunks: [
      {
        header: '@@ -0,0 +1,10 @@',
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: 10,
        lines: lines(
          1,
          Array.from({ length: 10 }, (_, i) => `const line${i + 1} = ${i + 1};`),
        ),
      },
    ],
  },
  {
    path: 'test/orders.spec.ts',
    previousPath: null,
    status: 'added',
    additions: 2,
    deletions: 0,
    truncated: false,
    hunks: [
      {
        header: '@@ -0,0 +1,2 @@',
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: 2,
        lines: lines(1, ["it('works', () => {", '});']),
      },
    ],
  },
];

const comment = (
  n: number,
  partial: Omit<CodeReviewComment, 'id' | 'quote' | 'postedToPr' | 'dimension'> &
    Partial<Pick<CodeReviewComment, 'dimension'>>,
): CodeReviewComment => ({
  id: UUID(900 + n),
  quote: 'quote',
  postedToPr: false,
  dimension: 'security',
  ...partial,
});

/** Orden de lectura esperado: c3 (ctrl:4), c1 (ctrl:8), c2 (svc:3), c4 (svc:10). */
export const reviewComments: CodeReviewComment[] = [
  comment(1, {
    path: 'src/orders/orders.controller.ts',
    line: 8,
    severity: 'HIGH',
    title: 'BOLA: no ownership check',
    body: `Any user can read any order. ${HOSTILE_IMG}`,
    suggestion: 'return this.service.findForOwner(id, user.id);',
  }),
  comment(2, {
    path: 'src/orders/orders.service.ts',
    line: 3,
    severity: 'MEDIUM',
    dimension: 'architecture',
    title: 'Service reads the DB directly',
    body: 'Move the query into a repository so the service stays testable.',
    suggestion: null,
  }),
  comment(3, {
    path: 'src/orders/orders.controller.ts',
    line: 4,
    severity: 'LOW',
    dimension: 'readability',
    title: 'Name the route constant',
    body: 'Prefer a constant for the route prefix used in several places.',
    suggestion: null,
  }),
  comment(4, {
    path: 'src/orders/orders.service.ts',
    line: 10,
    severity: 'INFO',
    dimension: 'tests',
    title: 'Nice small functions',
    body: 'These helpers are easy to test; consider adding unit tests.',
    suggestion: null,
  }),
];

const aiMeta = {
  status: 'ok' as const,
  errorCode: null,
  promptRef: 'code-review@1',
  provider: 'anthropic',
  model: 'claude-test',
  discarded: 2,
};

export function codeGrade(overrides: Partial<GradeView> = {}): GradeView {
  return {
    id: UUID(400),
    interviewId: INTERVIEW,
    template: 'API',
    status: 'READY',
    partial: false,
    attempt: 1,
    score: 72.4,
    parts: [
      { key: 'tests', weight: 60, score: 75, status: 'ok' },
      { key: 'review', weight: 25, score: 66.7, status: 'ok' },
      { key: 'static', weight: 15, score: 72, status: 'ok' },
    ],
    tests: {
      runId: UUID(500),
      outcome: 'completed',
      errorCode: null,
      passed: 3,
      failed: 1,
      total: 4,
      durationMs: 4200,
      stories: [
        {
          storyKey: 'HU-1',
          title: 'List orders',
          passed: 2,
          total: 2,
          ratio: 1,
          status: 'complete',
          criteria: [
            {
              criterionKey: 'AC-1',
              passed: 2,
              total: 2,
              ratio: 1,
              tests: [
                { name: '[HU-1][AC-1] lists', status: 'passed' },
                { name: '[HU-1][AC-1] paginates', status: 'passed' },
              ],
            },
          ],
        },
        {
          storyKey: 'HU-2',
          title: 'Get one order',
          passed: 1,
          total: 2,
          ratio: 0.5,
          status: 'partial',
          criteria: [
            {
              criterionKey: 'AC-1',
              passed: 1,
              total: 2,
              ratio: 0.5,
              tests: [
                { name: '[HU-2][AC-1] returns 200', status: 'passed' },
                {
                  name: '[HU-2][AC-1] returns 404 for another tenant',
                  status: 'failed',
                  message: 'expected 404, got 200',
                },
              ],
            },
          ],
        },
      ],
      missing: [],
    },
    static: {
      signals: {
        typescript: {
          status: 'ok',
          errors: 1,
          diagnostics: [
            {
              path: 'src/orders/orders.service.ts',
              line: 3,
              code: 'TS2322',
              message: 'Type string is not assignable to number',
            },
          ],
        },
        eslint: { status: 'ok', config: 'repo', errors: 0, warnings: 2, messages: [] },
        candidateTests: {
          status: 'ok',
          passed: 5,
          failed: 0,
          skipped: 1,
          lineCoveragePct: 61.5,
        },
        secrets: {
          status: 'ok',
          total: 1,
          hits: [{ path: 'src/config.ts', line: 12, rule: 'aws-access-key' }],
        },
        npmAudit: { status: 'ok', critical: 0, high: 1, moderate: 2, low: 0 },
        commits: {
          status: 'ok',
          total: 2,
          items: [
            {
              sha: SHA_A,
              subject: 'feat: orders endpoint',
              bodyLength: 0,
              additions: 120,
              deletions: 4,
              filesChanged: 3,
              authoredAt: '2026-12-03T09:10:00.000Z',
              committedAt: '2026-12-03T09:10:00.000Z',
            },
            {
              sha: SHA_B,
              subject: `wip ${HOSTILE}`,
              bodyLength: 0,
              additions: 8,
              deletions: 2,
              filesChanged: 1,
              authoredAt: '2026-12-03T09:55:00.000Z',
              committedAt: '2026-12-03T09:55:00.000Z',
            },
          ],
        },
      },
      commits: {
        count: 2,
        conventionalRatio: 0.5,
        vagueMessages: 1,
        largeCommits: 0,
        spanMinutes: 45,
      },
      breakdown: [
        { key: 'typescript', score: 0.8, note: '1 error' },
        { key: 'secrets', score: 0, note: '1 hit' },
      ],
    },
    review: {
      ...aiMeta,
      summary: 'Solid structure, but the read endpoint misses an ownership check.',
      dimensions: [
        {
          key: 'security',
          level: 2,
          rationale: 'Reads by id without checking the tenant.',
          evidence: [
            {
              kind: 'code',
              path: 'src/orders/orders.service.ts',
              line: 7,
              quote: 'const line7 = 7;',
            },
            { kind: 'commit', sha: 'aaaaaaa', quote: 'feat: orders endpoint' },
            { kind: 'test', name: '[HU-2][AC-1] returns 404 for another tenant' },
          ],
        },
        {
          key: 'architecture',
          level: null,
          rationale: 'Not enough code to judge.',
          evidence: [],
        },
      ],
      comments: reviewComments,
      inputTruncated: false,
      pullRequest: { number: 7, url: 'https://github.com/acme/cand-repo/pull/7' },
    },
    qa: null,
    rubric: null,
    case: null,
    diff: { baseSha: SHA_A, headSha: SHA_B, files: diffFiles, omitted: [], truncated: false },
    promptVersions: ['code-review@1'],
    aiCallIds: [UUID(600)],
    discardedEvidence: 2,
    failureReason: null,
    startedAt: AT,
    finishedAt: '2026-12-03T10:04:00.000Z',
    updatedAt: '2026-12-03T10:04:00.000Z',
    ...overrides,
  };
}

export const qaPart: QaPart = {
  runId: UUID(501),
  outcome: 'completed',
  errorCode: null,
  candidateTests: 9,
  bugs: [
    {
      key: 'BUG-2',
      title: 'Discount applied twice',
      severity: 'MEDIUM',
      storyKey: 'HU-2',
      criterionKey: 'AC-1',
      caught: false,
      caughtBy: [],
      variantError: null,
    },
    {
      key: 'BUG-1',
      title: 'Negative stock accepted',
      severity: 'HIGH',
      storyKey: 'HU-1',
      criterionKey: 'AC-2',
      caught: true,
      caughtBy: ['tests/stock.spec.ts > stock > rejects negatives'],
      variantError: null,
    },
  ],
  falsePositives: [{ name: 'tests/cart.spec.ts > cart > rounds totals', message: 'expected 10.5' }],
  caughtWeight: 3,
  totalWeight: 5,
  penalty: 1,
  report: {
    ...aiMeta,
    promptRef: 'match-bug-report@1',
    discarded: 0,
    found: true,
    rows: 2,
    matches: [
      { row: 0, bugKey: 'BUG-1', quote: 'Stock can go below zero' },
      { row: 1, bugKey: null, quote: 'Button color is off' },
    ],
  },
};

export function qaGrade(overrides: Partial<GradeView> = {}): GradeView {
  return codeGrade({
    template: 'QA',
    score: 48,
    parts: [
      { key: 'qaBugs', weight: 60, score: 40, status: 'ok' },
      { key: 'review', weight: 25, score: 60, status: 'ok' },
      { key: 'bugReport', weight: 15, score: 50, status: 'ok' },
    ],
    tests: null,
    static: null,
    qa: qaPart,
    ...overrides,
  });
}

export const productRubric: RubricPart = {
  status: 'ok',
  errorCode: null,
  promptRef: 'grade-product@1',
  provider: 'anthropic',
  model: 'claude-test',
  discarded: 1,
  summary: 'Prioritizes with data and a clear MVP.',
  criteria: [
    {
      key: 'R-1',
      title: 'Prioritization',
      weight: 40,
      level: 3,
      justification: 'Orders the backlog by impact on no-shows.',
      quotes: ['reminders first because no-shows cost 18%', HOSTILE],
    },
    {
      key: 'R-2',
      title: 'Acceptance criteria',
      weight: 60,
      level: null,
      justification: 'No verifiable quote for the criteria.',
      quotes: [],
    },
  ],
  insights: [
    { insight: 'No-shows are the main cost', covered: true, quote: 'no-shows cost 18%' },
    { insight: 'Phone booking must stay', covered: false, quote: null },
  ],
  traps: null,
  flags: null,
};

export function productGrade(overrides: Partial<GradeView> = {}): GradeView {
  return codeGrade({
    template: 'PRODUCT',
    score: 60,
    parts: [
      { key: 'rubric', weight: 80, score: 55, status: 'ok' },
      { key: 'insights', weight: 20, score: 50, status: 'ok' },
    ],
    tests: null,
    static: null,
    review: null,
    diff: null,
    rubric: productRubric,
    promptVersions: ['grade-product@1'],
    ...overrides,
  });
}

export function hrGrade(): GradeView {
  return productGrade({
    template: 'HR',
    rubric: {
      ...productRubric,
      promptRef: 'grade-hr@1',
      traps: [
        {
          kind: 'BIAS',
          description: 'Manager asks for “young” profiles',
          detected: true,
          quote: 'age is not a requirement',
        },
        {
          kind: 'LABOR_COMPLIANCE',
          description: 'Unpaid trial week',
          detected: false,
          quote: null,
        },
      ],
      flags: [
        {
          kind: 'BIAS',
          title: 'Gendered wording',
          explanation: 'The profile asks for a “salesman”, which excludes candidates.',
          quote: 'we need a strong salesman',
        },
      ],
    },
  });
}

export function accountingGrade(): GradeView {
  return codeGrade({
    template: 'ACCOUNTING',
    score: 70,
    parts: [
      { key: 'caseKey', weight: 60, score: 75, status: 'ok' },
      { key: 'caseWriting', weight: 30, score: null, status: 'failed' },
      { key: 'caseEvidence', weight: 10, score: 80, status: 'ok' },
    ],
    partial: true,
    tests: null,
    static: null,
    review: null,
    diff: null,
    case: {
      key: {
        kind: 'ACCOUNTING',
        score: 75,
        parts: [
          { key: 'reconciliation', weight: 50, score: 1 },
          { key: 'adjustingEntries', weight: 50, score: 0.5 },
        ],
        detected: 2,
        expected: 3,
        falsePositives: ['BK-099'],
        items: [
          { key: 'BK-001', found: true, kindCorrect: true, amountCorrect: true },
          { key: 'LB-002', found: true, kindCorrect: true, amountCorrect: false },
          { key: 'BK-003', found: false, kindCorrect: false, amountCorrect: false },
        ],
      },
      evidence: {
        sheetCount: 3,
        formulaCells: 120,
        valueCells: 80,
        formulaRatio: 0.6,
        pivotTables: 1,
        tables: 2,
        externalLinks: 1,
      },
      writing: {
        ...productRubric,
        status: 'failed',
        errorCode: 'budget_exceeded',
        summary: null,
        criteria: [],
        insights: [],
      },
    },
    promptVersions: [],
  });
}

export function progress(overrides: Partial<GradeProgress> = {}): GradeProgress {
  return { status: 'RUNNING', partial: false, events: [], logTail: '', cursor: 0, ...overrides };
}
