import { testCaseResultSchema } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { createRedactor } from './redact.js';
import {
  mapTestName,
  parseVitestReport,
  TEST_MESSAGE_MAX_CHARS,
  TestsUnreadableError,
  toCandidateTestCases,
  toTestCases,
} from './report.js';

const redact = createRedactor(['super-secret-value']);

function report(assertions: object[], extra: object = {}): string {
  return JSON.stringify({
    numTotalTests: assertions.length,
    testResults: [
      { name: '/runner/tests/a.test.ts', status: 'failed', assertionResults: assertions, ...extra },
    ],
  });
}

describe('mapTestName', () => {
  it('maps [HU-n][AC-m] names to story and criterion keys', () => {
    expect(mapTestName('[HU-1][AC-1] creates a task')).toEqual({
      storyKey: 'HU-1',
      criterionKey: 'AC-1',
    });
    expect(mapTestName('[HU-3][AC-12] paginates')).toEqual({
      storyKey: 'HU-3',
      criterionKey: 'AC-12',
    });
  });

  it('returns null keys for names outside the convention', () => {
    for (const name of [
      'creates a task',
      '[HU-1] creates a task',
      '[HU-1][AC-1]',
      '[HU-1][AC-1]no space',
      ' [HU-1][AC-1] leading space',
      '[HU-4][AC-1] story out of range',
      '[HU-0][AC-1] story out of range',
    ]) {
      expect(mapTestName(name)).toEqual({ storyKey: null, criterionKey: null });
    }
  });
});

describe('toTestCases', () => {
  it('maps statuses, rounds durations, truncates and redacts failure messages', () => {
    const cases = toTestCases(
      parseVitestReport(
        report([
          { title: '[HU-1][AC-1] ok', status: 'passed', duration: 12.6, failureMessages: [] },
          {
            title: '[HU-1][AC-2] ko',
            status: 'failed',
            duration: 3.2,
            failureMessages: [`AssertionError super-secret-value ${'x'.repeat(2000)}`],
          },
          { title: 'helper check', status: 'skipped', duration: null },
          { title: '[HU-2][AC-1] todo', status: 'todo' },
        ]),
      ),
      redact,
    );
    expect(cases).toHaveLength(4);
    expect(cases[0]).toEqual({
      storyKey: 'HU-1',
      criterionKey: 'AC-1',
      name: '[HU-1][AC-1] ok',
      status: 'passed',
      durationMs: 13,
    });
    expect(cases[1]?.status).toBe('failed');
    expect(cases[1]?.message?.length).toBeLessThanOrEqual(TEST_MESSAGE_MAX_CHARS);
    expect(cases[1]?.message).not.toContain('super-secret-value');
    expect(cases[2]).toMatchObject({
      storyKey: null,
      criterionKey: null,
      status: 'skipped',
      durationMs: 0,
    });
    expect(cases[3]?.status).toBe('skipped');
    for (const c of cases) expect(testCaseResultSchema.safeParse(c).success).toBe(true);
  });

  it('caps the number of test cases at the contract limit', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      title: `[HU-1][AC-1] t${i}`,
      status: 'passed',
    }));
    expect(toTestCases(parseVitestReport(report(many)), redact)).toHaveLength(200);
  });

  it('treats a report without executed tests as unreadable', () => {
    const raw = report([], { message: 'SyntaxError: Unexpected token' });
    expect(() => toTestCases(parseVitestReport(raw), redact)).toThrow(TestsUnreadableError);
  });

  it('rejects invalid JSON or an unexpected shape', () => {
    expect(() => parseVitestReport('not json')).toThrow(TestsUnreadableError);
    expect(() => parseVitestReport('{"foo":1}')).toThrow(TestsUnreadableError);
  });
});

describe('toCandidateTestCases (GRADE de QA)', () => {
  const redact = createRedactor([]);
  const report = parseVitestReport(
    JSON.stringify({
      testResults: [
        {
          name: '/runner/tests/coupons.test.ts',
          status: 'failed',
          assertionResults: [
            {
              ancestorTitles: ['HU-1 · Coupons'],
              title: '[HU-1][AC-2] caps at 90%',
              status: 'passed',
              duration: 3,
            },
            {
              ancestorTitles: ['HU-1 · Coupons'],
              title: 'same',
              status: 'failed',
              failureMessages: ['boom'],
            },
            { ancestorTitles: ['HU-1 · Coupons'], title: 'same', status: 'passed' },
          ],
        },
        {
          name: '/runner/tests/broken.test.ts',
          status: 'failed',
          message: 'SyntaxError',
          assertionResults: [],
        },
      ],
    }),
  );

  it('names tests `<repo path> > <describe> > <test>`, unique, and keeps HU keys', () => {
    const { cases, unloadedFiles } = toCandidateTestCases(report, redact, {
      mountRoot: '/runner/tests',
      repoDir: 'tests',
    });
    expect(unloadedFiles).toBe(1);
    expect(cases.map((c) => c.name)).toEqual([
      'tests/coupons.test.ts > HU-1 · Coupons > [HU-1][AC-2] caps at 90%',
      'tests/coupons.test.ts > HU-1 · Coupons > same',
      'tests/coupons.test.ts > HU-1 · Coupons > same (2)',
    ]);
    expect(cases[0]).toMatchObject({ storyKey: 'HU-1', criterionKey: 'AC-2', status: 'passed' });
    expect(cases[1]).toMatchObject({ storyKey: null, status: 'failed', message: 'boom' });
  });

  it('accepts zero tests (a candidate whose files do not load)', () => {
    const empty = parseVitestReport(JSON.stringify({ testResults: [] }));
    expect(
      toCandidateTestCases(empty, redact, { mountRoot: '/runner/tests', repoDir: 'tests' }).cases,
    ).toEqual([]);
  });
});
