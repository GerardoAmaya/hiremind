import { generatedChallengeSchema, type GeneratedChallenge } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { sampleGeneratedChallenge } from '../test/challenge-fixtures.js';
import { evaluateRun, runFeedback } from './challenge-runs.js';
import {
  extractTestNames,
  hiddenTestNames,
  validateGeneratedChallenge,
} from './challenge-validation.js';

function withTests(content: string, path = 'hu-1.test.ts'): GeneratedChallenge {
  const base = sampleGeneratedChallenge();
  return {
    ...base,
    hiddenTests: [{ path, content }, ...base.hiddenTests.slice(1)],
  };
}

const HEADER = `import { it } from 'vitest';\nimport assert from 'node:assert';\nconst B = process.env.CHALLENGE_BASE_URL;\n`;
const VALID_HU1 = `${HEADER}it('[HU-1][AC-1] ok', async () => { assert.ok((await fetch(B + '/a')).ok); });
it('[HU-1][AC-2] ok', async () => { assert.ok((await fetch(B + '/b')).ok); });\n`;

describe('generated challenge semantic validation', () => {
  it('accepts the sample challenge and maps every test to its story and criterion', () => {
    const challenge = sampleGeneratedChallenge();
    expect(generatedChallengeSchema.parse(challenge)).toEqual(challenge);
    expect(validateGeneratedChallenge(challenge)).toEqual([]);
    expect(
      hiddenTestNames(challenge.hiddenTests).map((t) => `${t.storyKey}/${t.criterionKey}`),
    ).toEqual(['HU-1/AC-1', 'HU-1/AC-2', 'HU-2/AC-1', 'HU-3/AC-1']);
    expect(validateGeneratedChallenge(withTests(VALID_HU1))).toEqual([]);
  });

  it('rejects test names that break the [HU-n][AC-m] convention', () => {
    const errors = validateGeneratedChallenge(
      withTests(VALID_HU1.replace("'[HU-1][AC-2] ok'", "'creates a task'")),
    );
    expect(errors.join('\n')).toContain('must start with [HU-n][AC-m]');
    expect(errors.join('\n')).toContain('HU-1/AC-2 has no hidden test');
  });

  it('rejects dynamic test names and interpolation', () => {
    const dynamic = validateGeneratedChallenge(
      withTests(`${VALID_HU1}const n = 'x';\nit(n, async () => { await fetch(B); });\n`),
    );
    expect(dynamic.join('\n')).toContain('plain string literal');
    const interpolated = validateGeneratedChallenge(
      withTests(
        `${VALID_HU1}it(\`[HU-1][AC-1] \${'x'} again\`, async () => { await fetch(B); });\n`,
      ),
    );
    expect(interpolated.join('\n')).toContain('interpolation');
  });

  it('rejects missing criteria coverage and tests pointing to missing stories or criteria', () => {
    const base = sampleGeneratedChallenge();
    const noHu3 = {
      ...base,
      hiddenTests: [
        base.hiddenTests[0] ?? { path: 'x', content: '' },
        {
          path: 'hu-2.test.ts',
          content: `${HEADER}it('[HU-2][AC-1] ok', async () => { await fetch(B); });\nit('[HU-2][AC-7] ghost', async () => { await fetch(B); });\n`,
        },
      ],
    };
    const errors = validateGeneratedChallenge(noHu3).join('\n');
    expect(errors).toContain('HU-3/AC-1 has no hidden test');
    expect(errors).toContain('points to missing HU-2/AC-7');
  });

  it('rejects forbidden imports, require, dynamic import and other env variables', () => {
    for (const [code, message] of [
      [
        `import { exec } from 'node:child_process';\n${VALID_HU1}`,
        'forbidden import "node:child_process"',
      ],
      [`import fs from 'fs';\n${VALID_HU1}`, 'forbidden import "fs"'],
      [`import 'some-package';\n${VALID_HU1}`, 'forbidden import "some-package"'],
      [`${VALID_HU1}const x = require('fs');\n`, 'require() is not allowed'],
      [`${VALID_HU1}await import('node:fs');\n`, 'dynamic import() is not allowed'],
      [`${VALID_HU1}const t = process.env.GITHUB_TOKEN;\n`, 'only process.env.CHALLENGE_BASE_URL'],
      [`${VALID_HU1}const t = process.env['SECRET'];\n`, 'computed process.env access'],
      [`${VALID_HU1}eval('1');\n`, 'eval/Function is not allowed'],
      [`${VALID_HU1}await fetch('https://evil.example/x');\n`, 'must not hardcode URLs'],
      [`${VALID_HU1}it.only('[HU-1][AC-1] x', () => {});\n`, '.only/.skip'],
    ] as const) {
      expect(validateGeneratedChallenge(withTests(code)).join('\n')).toContain(message);
    }
  });

  it('requires the base URL from CHALLENGE_BASE_URL and global fetch', () => {
    const noBase = `import { it } from 'vitest';\nit('[HU-1][AC-1] a', () => {});\nit('[HU-1][AC-2] b', () => {});\n`;
    const errors = validateGeneratedChallenge(withTests(noBase)).join('\n');
    expect(errors).toContain('process.env.CHALLENGE_BASE_URL');
    expect(errors).toContain('global fetch');
  });

  it('rejects reference files outside src/ and path traversal', () => {
    const base = sampleGeneratedChallenge();
    for (const path of [
      'package.json',
      'hidden-tests/x.ts',
      'src/../package.json',
      '/etc/passwd',
    ]) {
      const challenge = { ...base, referenceSolution: [{ path, content: 'x' }] };
      // `..` y rutas absolutas ya los corta Zod; lo demás, la regla semántica.
      const zod = generatedChallengeSchema.safeParse(challenge);
      const errors = zod.success ? validateGeneratedChallenge(challenge) : ['zod'];
      expect(errors.length).toBeGreaterThan(0);
    }
    const nested = withTests(VALID_HU1, 'nested/hu-1.test.ts');
    expect(validateGeneratedChallenge(nested).join('\n')).toContain('flat');
  });

  it('checks story order, difficulty and the contract story keys', () => {
    const base = sampleGeneratedChallenge();
    const [s1, s2, s3] = base.stories;
    const endpoint = base.contract[0];
    if (s1 === undefined || s2 === undefined || s3 === undefined || endpoint === undefined) {
      throw new Error('fixture');
    }
    const swapped = {
      ...base,
      stories: [s1, { ...s2, difficulty: 'OPEN' as const }, s3],
      contract: [{ ...endpoint, storyKeys: ['HU-1'] }],
    };
    expect(validateGeneratedChallenge(swapped).join('\n')).toContain(
      'HU-2 must have difficulty MEDIUM',
    );
  });

  it('enforces byte size limits', () => {
    const big = 'x'.repeat(40_000) + 'ñ'.repeat(20_000);
    const base = sampleGeneratedChallenge();
    const challenge = { ...base, referenceSolution: [{ path: 'src/big.ts', content: big }] };
    expect(validateGeneratedChallenge(challenge).join('\n')).toContain('src/big.ts is too large');
  });

  it('extracts literal names with escaped quotes', () => {
    expect(extractTestNames(`it('[HU-1][AC-1] it\\'s fine', () => {}); x.test('no');`)).toEqual([
      "[HU-1][AC-1] it's fine",
    ]);
  });
});

describe('runner result evaluation', () => {
  const challenge = sampleGeneratedChallenge();
  const expected = hiddenTestNames(challenge.hiddenTests);
  const result = (
    statuses: ('passed' | 'failed')[],
    outcome: 'completed' | 'error' = 'completed',
  ) => ({
    runId: '00000000-0000-7000-8000-000000000001',
    outcome,
    tests: expected.map((e, i) => ({
      storyKey: e.storyKey,
      criterionKey: e.criterionKey,
      name: e.name,
      status: statuses[i] ?? ('failed' as const),
      durationMs: 1,
    })),
    durationMs: 10,
    logTail: '',
  });

  it('reference: ok only when every expected test passed', () => {
    expect(
      evaluateRun('VALIDATE_REFERENCE', result(['passed', 'passed', 'passed', 'passed']), expected)
        .ok,
    ).toBe(true);
    const failing = evaluateRun(
      'VALIDATE_REFERENCE',
      result(['failed', 'passed', 'passed', 'passed']),
      expected,
    );
    expect(failing.ok).toBe(false);
    expect(failing.problems[0]).toContain('reference solution fails');
    const missing = evaluateRun(
      'VALIDATE_REFERENCE',
      { ...result(['passed']), tests: result(['passed']).tests.slice(0, 1) },
      expected,
    );
    expect(missing.ok).toBe(false);
    expect(
      evaluateRun(
        'VALIDATE_REFERENCE',
        result(['passed', 'passed', 'passed', 'passed'], 'error'),
        expected,
      ).ok,
    ).toBe(false);
  });

  it('template: ok only when no story test passes', () => {
    expect(
      evaluateRun('VALIDATE_TEMPLATE', result(['failed', 'failed', 'failed', 'failed']), expected)
        .ok,
    ).toBe(true);
    const leaky = evaluateRun(
      'VALIDATE_TEMPLATE',
      result(['passed', 'failed', 'failed', 'failed']),
      expected,
    );
    expect(leaky.ok).toBe(false);
    expect(
      runFeedback([{ purpose: 'VALIDATE_TEMPLATE', problems: leaky.problems, logTail: 'log' }]),
    ).toContain('empty template already passes');
  });
});
