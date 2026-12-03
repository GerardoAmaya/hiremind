import { generatedChallengeSchema, type GeneratedChallenge } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { sampleGeneratedChallenge } from '../test/challenge-fixtures.js';
import { evaluateRun, runFeedback } from './challenge-runs.js';
import { loadSampleChallenge } from './challenge-samples.js';
import {
  extractTestNames,
  hiddenTestNames,
  validateGeneratedChallenge,
} from './challenge-validation.js';

const validateApi = (challenge: GeneratedChallenge): string[] =>
  validateGeneratedChallenge(challenge, 'API');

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
    expect(validateApi(challenge)).toEqual([]);
    expect(
      hiddenTestNames(challenge.hiddenTests).map((t) => `${t.storyKey}/${t.criterionKey}`),
    ).toEqual(['HU-1/AC-1', 'HU-1/AC-2', 'HU-2/AC-1', 'HU-3/AC-1']);
    expect(validateApi(withTests(VALID_HU1))).toEqual([]);
  });

  it('rejects test names that break the [HU-n][AC-m] convention', () => {
    const errors = validateApi(
      withTests(VALID_HU1.replace("'[HU-1][AC-2] ok'", "'creates a task'")),
    );
    expect(errors.join('\n')).toContain('must start with [HU-n][AC-m]');
    expect(errors.join('\n')).toContain('HU-1/AC-2 has no hidden test');
  });

  it('rejects dynamic test names and interpolation', () => {
    const dynamic = validateApi(
      withTests(`${VALID_HU1}const n = 'x';\nit(n, async () => { await fetch(B); });\n`),
    );
    expect(dynamic.join('\n')).toContain('plain string literal');
    const interpolated = validateApi(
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
    const errors = validateApi(noHu3).join('\n');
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
      expect(validateApi(withTests(code)).join('\n')).toContain(message);
    }
  });

  it('requires the base URL from CHALLENGE_BASE_URL and global fetch', () => {
    const noBase = `import { it } from 'vitest';\nit('[HU-1][AC-1] a', () => {});\nit('[HU-1][AC-2] b', () => {});\n`;
    const errors = validateApi(withTests(noBase)).join('\n');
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
      const errors = zod.success ? validateApi(challenge) : ['zod'];
      expect(errors.length).toBeGreaterThan(0);
    }
    const nested = withTests(VALID_HU1, 'nested/hu-1.test.ts');
    expect(validateApi(nested).join('\n')).toContain('flat');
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
    expect(validateApi(swapped).join('\n')).toContain('HU-2 must have difficulty MEDIUM');
  });

  it('enforces byte size limits', () => {
    const big = 'x'.repeat(40_000) + 'ñ'.repeat(20_000);
    const base = sampleGeneratedChallenge();
    const challenge = { ...base, referenceSolution: [{ path: 'src/big.ts', content: big }] };
    expect(validateApi(challenge).join('\n')).toContain('src/big.ts is too large');
  });

  it('extracts literal names with escaped quotes', () => {
    expect(extractTestNames(`it('[HU-1][AC-1] it\\'s fine', () => {}); x.test('no');`)).toEqual([
      "[HU-1][AC-1] it's fine",
    ]);
  });
});

describe('validation against the runner sample challenges (validated end to end in Docker)', () => {
  it('accepts the sample-api fixture as an API challenge', async () => {
    const challenge = await loadSampleChallenge('API');
    expect(validateGeneratedChallenge(challenge, 'API')).toEqual([]);
    const names = hiddenTestNames(challenge.hiddenTests);
    const criteria = challenge.stories.flatMap((s) => s.criteria.map((c) => `${s.key}/${c.key}`));
    expect(new Set(names.map((n) => `${n.storyKey}/${n.criterionKey}`))).toEqual(new Set(criteria));
  });

  it('accepts the sample-fullstack fixture as a FULLSTACK challenge', async () => {
    const challenge = await loadSampleChallenge('FULLSTACK');
    expect(validateGeneratedChallenge(challenge, 'FULLSTACK')).toEqual([]);
    expect(hiddenTestNames(challenge.hiddenTests).length).toBeGreaterThanOrEqual(
      challenge.stories.reduce((n, s) => n + s.criteria.length, 0),
    );
  });

  it('rejects each fixture under the other template', async () => {
    const api = validateGeneratedChallenge(await loadSampleChallenge('API'), 'FULLSTACK').join(
      '\n',
    );
    expect(api).toContain('hu-1.spec.ts');
    expect(api).toContain('forbidden import "vitest"');
    expect(api).toContain('must live under /api/');
    const fullstack = validateGeneratedChallenge(await loadSampleChallenge('FULLSTACK'), 'API');
    expect(fullstack.join('\n')).toContain('hu-1.test.ts');
    expect(fullstack.join('\n')).toContain('forbidden import "@playwright/test"');
    expect(fullstack.join('\n')).toContain('src/web/App.tsx must be a .ts or .json file');
  });
});

describe('FULLSTACK (Playwright) semantic validation', () => {
  const PW_HEADER = `import { expect, test, type APIRequestContext } from '@playwright/test';\n`;
  const PW_VALID = `${PW_HEADER}
test('[HU-1][AC-1] adds a task from the form', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Title', { exact: true }).fill('a');
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'a' })).toHaveCount(1);
});
test('[HU-1][AC-2] rejects an empty title', async ({ request }) => {
  const res = await request.post('/api/tasks', { data: {} });
  expect(res.status()).toBe(400);
});
`;
  const HU23 = `${PW_HEADER}
test('[HU-2][AC-1] lists', async ({ request }) => {
  expect((await request.get('/api/tasks')).status()).toBe(200);
});
test('[HU-3][AC-1] filters', async ({ request }) => {
  expect((await request.get('/api/tasks?status=done')).status()).toBe(200);
});
`;

  function fullstack(hu1: string, path = 'hu-1.spec.ts'): GeneratedChallenge {
    const base = sampleGeneratedChallenge();
    return {
      ...base,
      contract: base.contract.map((e) => ({ ...e, path: `/api${e.path}` })),
      hiddenTests: [
        { path, content: hu1 },
        { path: 'hidden-tests/hu-2-3.spec.ts', content: HU23 },
      ],
      referenceSolution: [
        { path: 'src/server/routes.ts', content: 'export const x = 1;\n' },
        { path: 'src/web/App.tsx', content: 'export function App() { return null; }\n' },
        { path: 'src/web/styles.css', content: 'body { margin: 0; }\n' },
      ],
    };
  }

  const validate = (challenge: GeneratedChallenge): string =>
    validateGeneratedChallenge(challenge, 'FULLSTACK').join('\n');

  it('accepts top-level Playwright tests with relative paths and maps their names', () => {
    expect(validate(fullstack(PW_VALID))).toBe('');
    expect(
      hiddenTestNames(fullstack(PW_VALID).hiddenTests).map((t) => t.name.slice(0, 12)),
    ).toEqual(['[HU-1][AC-1]', '[HU-1][AC-2]', '[HU-2][AC-1]', '[HU-3][AC-1]']);
  });

  it('rejects the Playwright anti-patterns from the runner docs', () => {
    const cases: [string, string][] = [
      [`${PW_VALID}import fs from 'node:fs';\n`, 'forbidden import "node:fs"'],
      [`import { it } from 'vitest';\n${PW_VALID}`, 'forbidden import "vitest"'],
      [
        PW_VALID.replace("page.goto('/')", "page.goto('http://challenge-app:3000/')"),
        'relative paths only',
      ],
      [PW_VALID.replace("page.goto('/')", "page.goto('//evil.example/')"), 'relative paths only'],
      [
        PW_VALID.replace("request.post('/api/tasks'", 'request.post(process.env.X + "/api/tasks"'),
        'process.env is not allowed',
      ],
      [`${PW_VALID}const c = page.getByRole('checkbox'); await c.check();\n`, 'click() + expect'],
      [`${PW_VALID}await page.waitForTimeout(1000);\n`, 'waitForTimeout'],
      [
        `${PW_HEADER}test.describe('HU-1', () => {\n  test('[HU-1][AC-1] a', async () => {});\n  test('[HU-1][AC-2] b', async () => {});\n});\n`,
        'test.describe',
      ],
      [`${PW_VALID}test.only('[HU-1][AC-1] again', async () => {});\n`, 'test.describe/.only'],
      [`${PW_VALID}test.skip('[HU-1][AC-1] again', async () => {});\n`, 'test.describe/.only'],
      [`${PW_VALID}test.beforeAll(async () => {});\n`, 'hooks are not allowed'],
      [
        `${PW_VALID}function wrap() {\n  test('[HU-1][AC-1] nested', async () => {});\n}\n`,
        'top level',
      ],
      [PW_VALID.replace("'[HU-1][AC-2] rejects an empty title'", "'rejects'"), 'HU-1/AC-2 has no'],
      [`${PW_VALID}const n = 'x';\ntest(n, async () => {});\n`, 'plain string literal'],
      [`${PW_VALID}eval('1');\n`, 'eval/Function'],
    ];
    for (const [code, message] of cases) {
      expect(validate(fullstack(code)), message).toContain(message);
    }
    expect(validate(fullstack(PW_VALID, 'hu-1.test.ts'))).toContain('hu-1.spec.ts');
    expect(validate(fullstack(PW_VALID, 'e2e/hu-1.spec.ts'))).toContain('hu-1.spec.ts');
  });

  it('requires reference files under src/server or src/web and contract paths under /api/', () => {
    const base = fullstack(PW_VALID);
    for (const path of ['src/server.ts', 'src/routes/tasks.ts', 'package.json', 'src/web/x.sh']) {
      expect(validate({ ...base, referenceSolution: [{ path, content: 'x' }] })).toContain(
        `reference file ${path} must be`,
      );
    }
    const outside = { ...base, contract: sampleGeneratedChallenge().contract };
    expect(validate(outside)).toContain('POST /tasks must live under /api/');
    const big = {
      ...base,
      referenceSolution: [{ path: 'src/web/App.tsx', content: 'ñ'.repeat(40_000) }],
    };
    expect(validate(big)).toContain('src/web/App.tsx is too large');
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
