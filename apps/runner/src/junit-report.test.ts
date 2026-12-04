import { describe, expect, it } from 'vitest';
import { mergeJunitCases, parseJunitXml } from './junit-report.js';
import { MAX_TEST_CASES, TestsUnreadableError } from './report.js';

const redact = (text: string): string => text.replaceAll('s3cr3t', '[redacted]');

// Salida real de `node --test --test-reporter=junit` (recortada).
const NODE_JUNIT = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testsuite name="orders" tests="4" failures="1" skipped="1">
    <testcase name="HU-1 AC-1 lists the orders" time="0.012" classname="test" file="/app/hiremind-tests/orders.test.mjs"/>
    <testcase name="HU-1 AC-2 returns 404 for an unknown customer" time="0.004" classname="test">
      <failure type="testCodeFailure" message="Expected 404 &amp; got 500 (token s3cr3t)">
AssertionError [ERR_ASSERTION]: Expected 404
      </failure>
    </testcase>
    <testcase name="HU-2 AC-1 is pending" time="0" classname="test">
      <skipped type="skipped" message="todo"/>
    </testcase>
    <testcase name="helper works" time="0.001" classname="test"/>
  </testsuite>
</testsuites>`;

// Salida literal de Node 22.23 (`node --test --test-reporter=junit "hiremind-tests/**/*.test.mjs"`).
const NODE_22_REAL = String.raw`<?xml version="1.0" encoding="utf-8"?>
<testsuites>
	<testcase name="HU-1 AC-1 ok" time="0.000337" classname="test"/>
	<testcase name="HU-1 AC-2 ko" time="0.000349" classname="test" failure="Expected values to be strictly equal:1 !== 2">
		<failure type="testCodeFailure" message="Expected values to be strictly equal:1 !== 2">
[Error [ERR_TEST_FAILURE]: Expected values to be strictly equal:

1 !== 2
] {
  code: 'ERR_TEST_FAILURE',
  failureType: 'testCodeFailure',
  cause: AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  
  1 !== 2
  
      at TestContext.&lt;anonymous> (file:///app/hiremind-tests/a.test.mjs:4:37)
      at Test.runInAsyncScope (node:async_hooks:214:14)
      at Test.run (node:internal/test_runner/test:1047:25)
      at Test.processPendingSubtests (node:internal/test_runner/test:744:18)
      at Test.postRun (node:internal/test_runner/test:1173:19)
      at Test.run (node:internal/test_runner/test:1101:12)
      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:296:3) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 1,
    expected: 2,
    operator: 'strictEqual',
    diff: 'simple'
  }
}
		</failure>
	</testcase>
	<!-- tests 2 -->
	<!-- suites 0 -->
	<!-- pass 1 -->
	<!-- fail 1 -->
	<!-- cancelled 0 -->
	<!-- skipped 0 -->
	<!-- todo 0 -->
	<!-- duration_ms 38.551792 -->
</testsuites>
`;

describe('parseJunitXml', () => {
  it('reads the literal output of node 22 (multi-line failure body, unescaped >)', () => {
    expect(parseJunitXml(NODE_22_REAL, redact).map((t) => [t.name, t.status, t.message])).toEqual([
      ['HU-1 AC-1 ok', 'passed', undefined],
      ['HU-1 AC-2 ko', 'failed', 'Expected values to be strictly equal:1 !== 2'],
    ]);
  });

  it('reads node --test output, tags HU/AC and keeps failure messages redacted', () => {
    const cases = parseJunitXml(NODE_JUNIT, redact);
    expect(cases).toEqual([
      {
        storyKey: 'HU-1',
        criterionKey: 'AC-1',
        name: 'HU-1 AC-1 lists the orders',
        status: 'passed',
        durationMs: 12,
      },
      {
        storyKey: 'HU-1',
        criterionKey: 'AC-2',
        name: 'HU-1 AC-2 returns 404 for an unknown customer',
        status: 'failed',
        durationMs: 4,
        message: 'Expected 404 & got 500 (token [redacted])',
      },
      {
        storyKey: 'HU-2',
        criterionKey: 'AC-1',
        name: 'HU-2 AC-1 is pending',
        status: 'skipped',
        durationMs: 0,
        message: 'todo',
      },
      { storyKey: null, criterionKey: null, name: 'helper works', status: 'passed', durationMs: 1 },
    ]);
  });

  it('reads pytest / Surefire style: tag in the class, error body as message, CDATA', () => {
    const xml = `<testsuite name="pytest">
      <testcase classname="tests.test_hu_2_ac_3" name="test_rejects_empty" time="1.5">
        <error><![CDATA[KeyError: 'id' <boom>]]></error>
      </testcase>
      <testcase classname='com.acme.HU3_AC1Test' name='creates &lt;order&gt;' time='0.2'/>
    </testsuite>`;
    const cases = parseJunitXml(xml, redact);
    expect(cases).toEqual([
      {
        storyKey: 'HU-2',
        criterionKey: 'AC-3',
        name: 'tests.test_hu_2_ac_3 › test_rejects_empty',
        status: 'failed',
        durationMs: 1500,
        message: "KeyError: 'id' <boom>",
      },
      {
        storyKey: 'HU-3',
        criterionKey: 'AC-1',
        name: 'com.acme.HU3_AC1Test › creates <order>',
        status: 'passed',
        durationMs: 200,
      },
    ]);
  });

  it('rejects DOCTYPE/ENTITY (no entity expansion) and documents that are not JUnit', () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><testsuite><testcase name="&lol;"/></testsuite>`;
    expect(() => parseJunitXml(bomb, redact)).toThrow(TestsUnreadableError);
    expect(() => parseJunitXml('{"tests": []}', redact)).toThrow(TestsUnreadableError);
    expect(() => parseJunitXml('<testsuite><testcase name="x">', redact)).toThrow(
      TestsUnreadableError,
    );
  });

  it('does not decode unknown entities and caps names and messages', () => {
    const long = 'x'.repeat(2000);
    const xml = `<testsuite><testcase name="HU-1 AC-1 &foo; ${long}"><failure message="${long}"/></testcase></testsuite>`;
    const [only] = parseJunitXml(xml, redact);
    expect(only?.name.startsWith('HU-1 AC-1 &foo; ')).toBe(true);
    expect(only?.name.length).toBeLessThanOrEqual(300);
    expect(only?.message?.length).toBeLessThanOrEqual(500);
  });

  it('stays linear on hostile input (many unclosed tags)', () => {
    const hostile = `<testsuite>${'<testcase name="a"/><failure '.repeat(20_000)}</testsuite>`;
    const longAttr = `<testsuite><testcase ${'a'.repeat(500_000)} name="HU-1 AC-1 x"><failure>${'<'.repeat(500_000)}${'<![CDATA['.repeat(50_000)}</failure></testcase></testsuite>`;
    const started = Date.now();
    const cases = parseJunitXml(hostile, redact);
    expect(cases.length).toBeGreaterThan(0);
    expect(parseJunitXml(longAttr, redact)[0]?.storyKey).toBe('HU-1');
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('mergeJunitCases', () => {
  it('puts tagged tests first and caps the total', () => {
    const untagged = Array.from({ length: MAX_TEST_CASES }, (_, i) => ({
      storyKey: null,
      criterionKey: null,
      name: `u${String(i)}`,
      status: 'passed' as const,
      durationMs: 0,
    }));
    const tagged = [
      {
        storyKey: 'HU-1',
        criterionKey: 'AC-1',
        name: 'HU-1 AC-1 t',
        status: 'passed' as const,
        durationMs: 0,
      },
    ];
    const merged = mergeJunitCases([untagged, tagged]);
    expect(merged).toHaveLength(MAX_TEST_CASES);
    expect(merged[0]?.name).toBe('HU-1 AC-1 t');
  });
});
