import { testCaseResultSchema } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { parsePlaywrightReport, playwrightToTestCases } from './playwright-report.js';
import { createRedactor } from './redact.js';
import { TEST_MESSAGE_MAX_CHARS, TestsUnreadableError } from './report.js';

const redact = createRedactor(['super-secret-value']);

/** Forma del reporter `json` de Playwright 1.65 (recortada a lo relevante). */
function spec(title: string, results: object[]): object {
  return { title, ok: true, tests: [{ projectName: 'chromium', status: 'expected', results }] };
}
function report(suites: object[], extra: object = {}): string {
  return JSON.stringify({ config: {}, suites, errors: [], stats: { duration: 1234 }, ...extra });
}

describe('playwrightToTestCases', () => {
  it('maps statuses, keys, durations and cleans failure messages', () => {
    const raw = report([
      {
        title: 'hu1.spec.ts',
        file: 'hu1.spec.ts',
        specs: [
          spec('[HU-1][AC-1] adds a book', [{ status: 'passed', duration: 812.4 }]),
          spec('[HU-1][AC-2] rejects empty', [
            {
              status: 'failed',
              duration: 5003,
              error: {
                message: `\u001b[31mError: expect(locator).toBeVisible()\u001b[39m super-secret-value ${'x'.repeat(2000)}`,
              },
            },
          ]),
          spec('[HU-1][AC-3] times out', [
            {
              status: 'timedOut',
              duration: 30000,
              errors: [{ message: 'Test timeout of 30000ms' }],
            },
          ]),
          spec('helper without convention', [{ status: 'skipped', duration: 0 }]),
          spec('[HU-2][AC-1] never ran', []),
        ],
        // Una suite anidada (describe) también se recorre.
        suites: [
          {
            title: 'nested',
            specs: [spec('[HU-3][AC-12] nested', [{ status: 'interrupted', duration: 1 }])],
          },
        ],
      },
    ]);
    const cases = playwrightToTestCases(parsePlaywrightReport(raw), redact);
    expect(cases).toHaveLength(6);
    expect(cases[0]).toEqual({
      storyKey: 'HU-1',
      criterionKey: 'AC-1',
      name: '[HU-1][AC-1] adds a book',
      status: 'passed',
      durationMs: 812,
    });
    const failed = cases[1];
    expect(failed?.status).toBe('failed');
    expect(failed?.message).toMatch(/^Error: expect\(locator\)\.toBeVisible\(\)/);
    expect(failed?.message).not.toContain('\u001b');
    expect(failed?.message).not.toContain('super-secret-value');
    expect(failed?.message?.length).toBeLessThanOrEqual(TEST_MESSAGE_MAX_CHARS);
    expect(cases[2]).toMatchObject({ status: 'failed', message: 'Test timeout of 30000ms' });
    expect(cases[3]).toMatchObject({ storyKey: null, criterionKey: null, status: 'skipped' });
    expect(cases[4]).toMatchObject({ storyKey: 'HU-2', status: 'skipped', durationMs: 0 });
    expect(cases[5]).toMatchObject({ storyKey: 'HU-3', criterionKey: 'AC-12', status: 'failed' });
    expect(cases[5]?.message).toBeUndefined();
    for (const c of cases) expect(testCaseResultSchema.safeParse(c).success).toBe(true);
  });

  it('takes the last result when a test was retried', () => {
    const raw = report([
      {
        title: 'a.spec.ts',
        specs: [
          spec('[HU-1][AC-1] flaky', [
            { status: 'failed', duration: 10, error: { message: 'first try' } },
            { status: 'passed', duration: 20 },
          ]),
        ],
      },
    ]);
    expect(playwrightToTestCases(parsePlaywrightReport(raw), redact)[0]).toMatchObject({
      status: 'passed',
      durationMs: 20,
    });
  });

  it('caps the number of test cases at the contract limit', () => {
    const specs = Array.from({ length: 250 }, (_, i) =>
      spec(`[HU-1][AC-1] t${i}`, [{ status: 'passed', duration: 1 }]),
    );
    const raw = report([{ title: 'a.spec.ts', specs }]);
    expect(playwrightToTestCases(parsePlaywrightReport(raw), redact)).toHaveLength(200);
  });

  it('treats a report without collected tests (a file that does not compile) as unreadable', () => {
    const raw = report([], { errors: [{ message: 'SyntaxError: Unexpected token' }] });
    expect(() => playwrightToTestCases(parsePlaywrightReport(raw), redact)).toThrow(
      TestsUnreadableError,
    );
  });

  it('rejects invalid JSON or an unexpected shape', () => {
    expect(() => parsePlaywrightReport('not json')).toThrow(TestsUnreadableError);
    expect(() => parsePlaywrightReport('{"foo":1}')).toThrow(TestsUnreadableError);
    expect(() => parsePlaywrightReport('{"suites":[{"specs":[{"title":1}]}]}')).toThrow(
      TestsUnreadableError,
    );
  });
});
