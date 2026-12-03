import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyReplacements,
  applyToContent,
  checkReplacements,
  describeVariant,
  prepareVariant,
  ReplacementError,
  variantResult,
} from './variants.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'hm-var-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function reason(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof ReplacementError) return err.reason;
    throw err;
  }
  return undefined;
}

async function reasonAsync(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ReplacementError) return err.reason;
    throw err;
  }
  return undefined;
}

const SOURCE = 'const a = x >= 1;\nconst b = Math.round(y);\nconst c = 409;\n';

describe('applyToContent', () => {
  it('replaces each find exactly once, independent of list order', () => {
    const reps = [
      { find: 'Math.round(y)', replace: 'Math.floor(y)' },
      { find: 'x >= 1', replace: 'x > 1' },
    ];
    const expected = 'const a = x > 1;\nconst b = Math.floor(y);\nconst c = 409;\n';
    expect(applyToContent(SOURCE, reps, 'src/a.ts')).toBe(expected);
    expect(applyToContent(SOURCE, [...reps].reverse(), 'src/a.ts')).toBe(expected);
  });

  it('positions are taken on the original, so a replace cannot create a later find', () => {
    const out = applyToContent(
      'AB',
      [
        { find: 'A', replace: 'B' },
        { find: 'B', replace: 'C' },
      ],
      'f',
    );
    expect(out).toBe('BC');
  });

  it('fails when a find is missing', () => {
    expect(reason(() => applyToContent(SOURCE, [{ find: 'nope', replace: '' }], 'f'))).toBe(
      'find_not_found',
    );
  });

  it('fails when a find occurs more than once (also overlapping occurrences)', () => {
    expect(reason(() => applyToContent(SOURCE, [{ find: 'const', replace: 'let' }], 'f'))).toBe(
      'find_not_unique',
    );
    expect(reason(() => applyToContent('aaa', [{ find: 'aa', replace: 'b' }], 'f'))).toBe(
      'find_not_unique',
    );
  });

  it('fails when two replacements overlap, even partially', () => {
    expect(
      reason(() =>
        applyToContent(
          SOURCE,
          [
            { find: 'x >= 1;', replace: 'x > 1;' },
            { find: '1;\nconst b', replace: '2;\nconst b' },
          ],
          'f',
        ),
      ),
    ).toBe('overlapping');
    // Mismo find dos veces = solapado consigo mismo.
    expect(
      reason(() =>
        applyToContent(
          SOURCE,
          [
            { find: 'c = 409', replace: 'c = 400' },
            { find: 'c = 409', replace: 'c = 401' },
          ],
          'f',
        ),
      ),
    ).toBe('overlapping');
  });

  it('accepts adjacent (touching but not overlapping) replacements', () => {
    expect(
      applyToContent(
        'abcd',
        [
          { find: 'ab', replace: 'X' },
          { find: 'cd', replace: 'Y' },
        ],
        'f',
      ),
    ).toBe('XY');
  });
});

describe('checkReplacements', () => {
  const files = [{ path: 'src/a.ts', content: SOURCE }];

  it('validates against in-memory files', () => {
    expect(() => {
      checkReplacements(files, [{ path: 'src/a.ts', find: 'c = 409', replace: 'c = 400' }]);
    }).not.toThrow();
    expect(
      reason(() => {
        checkReplacements(files, [{ path: 'src/b.ts', find: 'x', replace: '' }]);
      }),
    ).toBe('file_missing');
  });
});

describe('applyReplacements (disk)', () => {
  async function workspace(): Promise<string> {
    const root = path.join(tmp, 'ws');
    await mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src', 'a.ts'), SOURCE);
    await writeFile(path.join(root, 'src', 'b.ts'), 'export const b = 1;\n');
    return root;
  }

  it('applies replacements across several files', async () => {
    const root = await workspace();
    await applyReplacements(root, [
      { path: 'src/a.ts', find: 'c = 409', replace: 'c = 400' },
      { path: 'src/b.ts', find: 'b = 1', replace: 'b = 2' },
    ]);
    expect(await readFile(path.join(root, 'src', 'a.ts'), 'utf8')).toContain('c = 400');
    expect(await readFile(path.join(root, 'src', 'b.ts'), 'utf8')).toBe('export const b = 2;\n');
  });

  it('is all-or-nothing: a bad replacement in a later file leaves earlier files untouched', async () => {
    const root = await workspace();
    const r = await reasonAsync(
      applyReplacements(root, [
        { path: 'src/a.ts', find: 'c = 409', replace: 'c = 400' },
        { path: 'src/b.ts', find: 'missing', replace: '' },
      ]),
    );
    expect(r).toBe('find_not_found');
    expect(await readFile(path.join(root, 'src', 'a.ts'), 'utf8')).toBe(SOURCE);
  });

  it('rejects unsafe paths, missing files and directories', async () => {
    const root = await workspace();
    for (const p of ['src/../../etc/passwd', '/etc/passwd', 'src//a.ts', 'src/a b.ts']) {
      expect(
        await reasonAsync(applyReplacements(root, [{ path: p, find: 'x', replace: '' }])),
        p,
      ).toBe('unsafe_path');
    }
    expect(
      await reasonAsync(applyReplacements(root, [{ path: 'src/zzz.ts', find: 'x', replace: '' }])),
    ).toBe('file_missing');
    expect(
      await reasonAsync(applyReplacements(root, [{ path: 'src', find: 'x', replace: '' }])),
    ).toBe('unsafe_path');
  });

  it('never follows a symlink out of the workspace', async () => {
    const root = await workspace();
    const outside = path.join(tmp, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.ts'), 'const c = 409;\n');
    await symlink(path.join(outside, 'secret.ts'), path.join(root, 'src', 'link.ts'));
    await symlink(outside, path.join(root, 'src', 'dir'));
    expect(
      await reasonAsync(
        applyReplacements(root, [{ path: 'src/link.ts', find: 'c = 409', replace: 'x' }]),
      ),
    ).toBe('unsafe_path');
    expect(
      await reasonAsync(
        applyReplacements(root, [{ path: 'src/dir/secret.ts', find: 'c = 409', replace: 'x' }]),
      ),
    ).toBe('unsafe_path');
    expect(await readFile(path.join(outside, 'secret.ts'), 'utf8')).toBe('const c = 409;\n');
  });
});

describe('prepareVariant', () => {
  it('copies the workspace without node_modules, leaves a mount point and applies the variant', async () => {
    const base = path.join(tmp, 'base');
    await mkdir(path.join(base, 'src'), { recursive: true });
    await mkdir(path.join(base, 'node_modules', 'fastify'), { recursive: true });
    await writeFile(path.join(base, 'node_modules', 'fastify', 'index.js'), '');
    await writeFile(path.join(base, 'package.json'), '{}');
    await writeFile(path.join(base, 'src', 'a.ts'), SOURCE);
    const dest = path.join(tmp, 'variants', '0');
    await prepareVariant(base, dest, {
      key: 'BUG-1',
      replacements: [{ path: 'src/a.ts', find: 'x >= 1', replace: 'x > 1' }],
    });
    expect(await readFile(path.join(dest, 'src', 'a.ts'), 'utf8')).toContain('x > 1');
    expect(await readFile(path.join(base, 'src', 'a.ts'), 'utf8')).toBe(SOURCE);
    expect((await stat(path.join(dest, 'node_modules'))).isDirectory()).toBe(true);
    await expect(stat(path.join(dest, 'node_modules', 'fastify'))).rejects.toThrow();
    expect(await readFile(path.join(dest, 'package.json'), 'utf8')).toBe('{}');
  });
});

describe('variantResult', () => {
  const tests = [
    { storyKey: 'HU-1', criterionKey: 'AC-1', name: 'a', status: 'passed' as const, durationMs: 1 },
    { storyKey: 'HU-1', criterionKey: 'AC-2', name: 'b', status: 'failed' as const, durationMs: 2 },
  ];

  it('maps completed variants with their tests', () => {
    const v = variantResult('BUG-1', { tests });
    expect(v).toEqual({ key: 'BUG-1', outcome: 'completed', tests });
    expect(describeVariant(v)).toBe('BUG-1: 1/2 hidden tests failed');
  });

  it('maps errors with their code and no tests', () => {
    const v = variantResult('ALL_BUGS', { errorCode: 'start_failed' });
    expect(v).toEqual({ key: 'ALL_BUGS', outcome: 'error', errorCode: 'start_failed', tests: [] });
    expect(describeVariant(v)).toBe('ALL_BUGS: error (start_failed)');
  });
});
