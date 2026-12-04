import { describe, expect, it } from 'vitest';
import { createRedactor } from './redact.js';
import {
  candidateTestCommand,
  describeSignals,
  detectTestRunner,
  finalizeSignals,
  parseAuditOutput,
  parseCandidateTests,
  parseEslintReport,
  parseTscOutputs,
  pickTsconfigs,
} from './signals.js';
import { auditArgs, staticStepArgs } from './steps.js';

const SECRET = 'value-found-by-the-secret-scan';
const redact = createRedactor([SECRET]);
const ok = (stdout: string, code: number | null = 2) => ({ stdout, code, timedOut: false });

describe('pickTsconfigs', () => {
  it('takes tsconfig.json first and skips build-only and unrelated files', () => {
    expect(
      pickTsconfigs([
        'tsconfig.server.json',
        'package.json',
        'tsconfig.build.json',
        'tsconfig.json',
      ]),
    ).toEqual(['tsconfig.json', 'tsconfig.server.json']);
    expect(
      pickTsconfigs(['tsconfig.a.json', 'tsconfig.b.json', 'tsconfig.c.json', 'tsconfig.d.json']),
    ).toHaveLength(3);
    expect(pickTsconfigs(['tsconfig..json', 'x.json'])).toEqual([]);
  });
});

describe('parseTscOutputs', () => {
  it('counts errors across projects once, keeps repo paths and redacts messages', () => {
    const line = `src/a.ts(3,7): error TS2322: Type '"${SECRET}"' is not assignable to type 'number'.`;
    const sig = parseTscOutputs(
      [ok(`${line}\nsrc/b.ts(10,1): error TS2304: Cannot find name 'x'.\n`), ok(`${line}\n`)],
      redact,
    );
    expect(sig.status).toBe('ok');
    expect(sig.errors).toBe(2);
    expect(sig.diagnostics[0]).toEqual({
      path: 'src/a.ts',
      line: 3,
      code: 'TS2322',
      message: `Type '"[REDACTED]"' is not assignable to type 'number'.`,
    });
    expect(JSON.stringify(sig)).not.toContain(SECRET);
  });

  it('counts global errors, drops unsafe paths and reports tool failures', () => {
    const sig = parseTscOutputs(
      [
        ok(
          "error TS5083: Cannot read file '/app/tsconfig.base.json'.\n../etc/x.ts(1,1): error TS1005: ';' expected.\n",
        ),
      ],
      redact,
    );
    expect(sig).toEqual({ status: 'ok', errors: 2, diagnostics: [] });
    expect(parseTscOutputs([ok('', 0)], redact)).toEqual({
      status: 'ok',
      errors: 0,
      diagnostics: [],
    });
    expect(parseTscOutputs([ok('Segmentation fault', 139)], redact).status).toBe('error');
    expect(parseTscOutputs([{ stdout: '', code: null, timedOut: true }], redact).status).toBe(
      'error',
    );
  });
});

describe('parseEslintReport', () => {
  it('maps the lint.mjs report and caps message length', () => {
    const raw = JSON.stringify({
      config: 'default',
      errors: 3,
      warnings: 1,
      messages: [
        { path: 'src/a.ts', line: 2, ruleId: 'no-var', severity: 'error', message: `x ${SECRET}` },
        { path: '/abs/escape.ts', line: 1, ruleId: null, severity: 'warning', message: 'm' },
        { path: 'src/b.ts', line: 0, ruleId: null, severity: 'warning', message: 'y'.repeat(400) },
      ],
    });
    const sig = parseEslintReport(raw, redact);
    expect(sig.status).toBe('ok');
    expect(sig.errors).toBe(3);
    expect(sig.messages).toHaveLength(2);
    expect(sig.messages[0]?.message).toBe('x [REDACTED]');
    expect(sig.messages[1]?.line).toBe(1);
    expect(sig.messages[1]?.message.length).toBeLessThanOrEqual(300);
  });

  it('is an error for garbage', () => {
    expect(parseEslintReport('not json', redact).status).toBe('error');
    expect(parseEslintReport('{"config":"other"}', redact).status).toBe('error');
  });
});

describe('parseAuditOutput', () => {
  it('reads metadata.vulnerabilities and fails closed to error', () => {
    const raw = JSON.stringify({
      metadata: {
        vulnerabilities: { info: 0, low: 1, moderate: 2, high: 3, critical: 4, total: 10 },
      },
    });
    expect(parseAuditOutput(raw)).toEqual({
      status: 'ok',
      critical: 4,
      high: 3,
      moderate: 2,
      low: 1,
    });
    expect(parseAuditOutput('{"error":{"code":"ENOTFOUND"}}').status).toBe('error');
    expect(parseAuditOutput('').status).toBe('error');
  });
});

describe('candidate tests', () => {
  it('detects vitest and jest scripts only', () => {
    expect(detectTestRunner('{"scripts":{"test":"vitest run"}}')).toBe('vitest');
    expect(detectTestRunner('{"scripts":{"test":"jest --runInBand"}}')).toBe('jest');
    expect(
      detectTestRunner('{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}'),
    ).toBeNull();
    expect(detectTestRunner('{"scripts":{"test":"mocha"}}')).toBeNull();
    expect(detectTestRunner('{}')).toBeNull();
    expect(detectTestRunner('nope')).toBeNull();
  });

  it('appends fixed flags to npm test (coverage only with an installed provider)', () => {
    expect(candidateTestCommand('vitest', null, '/out')).toEqual([
      'npm',
      'test',
      '--',
      '--reporter=json',
      '--outputFile=/out/candidate-tests.json',
    ]);
    expect(candidateTestCommand('vitest', 'v8', '/out')).toContain('--coverage.provider=v8');
    expect(candidateTestCommand('jest', 'v8', '/out')).toContain(
      '--coverageReporters=json-summary',
    );
  });

  it('parses the jest-compatible report and the coverage summary', () => {
    const report = JSON.stringify({
      numPassedTests: 4,
      numFailedTests: 1,
      numPendingTests: 2,
      numTodoTests: 1,
    });
    expect(parseCandidateTests(report, '{"total":{"lines":{"pct":81.25}}}')).toEqual({
      status: 'ok',
      passed: 4,
      failed: 1,
      skipped: 3,
      lineCoveragePct: 81.25,
    });
    expect(
      parseCandidateTests(report, '{"total":{"lines":{"pct":"Unknown"}}}').lineCoveragePct,
    ).toBeNull();
    expect(parseCandidateTests(report, null).lineCoveragePct).toBeNull();
    expect(parseCandidateTests(null, null).status).toBe('error');
  });
});

describe('finalizeSignals', () => {
  it('keeps valid sections and drops invalid ones without failing', () => {
    const { signals, dropped } = finalizeSignals({
      secrets: { status: 'ok', total: 0, hits: [] },
      npmAudit: { status: 'ok', critical: -1, high: 0, moderate: 0, low: 0 },
    });
    expect(signals).toEqual({ secrets: { status: 'ok', total: 0, hits: [] } });
    expect(dropped).toEqual(['npmAudit']);
    expect(describeSignals(signals)).toEqual(['secrets: ok, 0 hit(s)']);
  });
});

describe('isolation of the static steps', () => {
  const ctx = { workspace: '/tmp/ws', appImage: 'hiremind-runner-app:x', hostUser: '501:20' };

  it('runs tsc/ESLint/candidate tests with no network, read-only and unprivileged', () => {
    const args = staticStepArgs(ctx, {
      name: 'n',
      image: 'img',
      outDir: '/tmp/out',
      command: ['node', 'x'],
    });
    const joined = args.join(' ');
    expect(joined).toContain('--network none');
    expect(args).toContain('--read-only');
    expect(joined).toContain('--user 1000:1000');
    expect(joined).toContain('--cap-drop ALL');
    expect(joined).toContain('-v /tmp/ws:/app:ro');
    expect(joined).toContain('-v /tmp/out:/out');
    expect(args.slice(-3)).toEqual(['img', 'node', 'x']);
  });

  it('runs npm audit with network but a read-only workspace and no scripts', () => {
    const joined = auditArgs(ctx, 'a').join(' ');
    expect(joined).toContain('--network bridge');
    expect(joined).toContain('-v /tmp/ws:/app:ro');
    expect(joined).toContain('npm audit --json --package-lock-only');
  });
});
