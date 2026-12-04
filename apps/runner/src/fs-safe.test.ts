import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  collectFilesInside,
  copyTemplate,
  resolveInside,
  UnsafePathError,
  writeFilesInside,
} from './fs-safe.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'hm-fs-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('resolveInside', () => {
  it('resolves safe relative paths inside the root', () => {
    expect(resolveInside('/w', 'src/routes/tasks.ts')).toBe(path.resolve('/w/src/routes/tasks.ts'));
    expect(resolveInside('/w', '.gitignore')).toBe(path.resolve('/w/.gitignore'));
  });

  it('rejects traversal, absolute paths and odd characters', () => {
    for (const p of [
      '../x',
      'src/../../x',
      'src/..',
      '/etc/passwd',
      '',
      'src//x',
      './x',
      'src\\x',
      'a\0b',
      'src/$(id).ts',
      'src/x y.ts',
      'x'.repeat(201),
    ]) {
      expect(() => resolveInside('/w', p), p).toThrow(UnsafePathError);
    }
  });
});

describe('writeFilesInside', () => {
  it('writes nested files', async () => {
    await writeFilesInside(tmp, [{ path: 'src/a/b.ts', content: 'export {};' }]);
    expect(await readFile(path.join(tmp, 'src/a/b.ts'), 'utf8')).toBe('export {};');
  });

  it('rejects the whole bundle if any path is unsafe (nothing is written)', async () => {
    await expect(
      writeFilesInside(tmp, [
        { path: 'ok.ts', content: '1' },
        { path: '../escape.ts', content: '2' },
      ]),
    ).rejects.toThrow(UnsafePathError);
    await expect(stat(path.join(tmp, 'ok.ts'))).rejects.toThrow();
  });

  it('refuses to write through a symlinked directory that points outside', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'hm-out-'));
    try {
      await symlink(outside, path.join(tmp, 'link'));
      await expect(
        writeFilesInside(tmp, [{ path: 'link/pwned.ts', content: 'x' }]),
      ).rejects.toThrow(UnsafePathError);
      await expect(stat(path.join(outside, 'pwned.ts'))).rejects.toThrow();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('replaces a symlinked file instead of writing to its target', async () => {
    const target = path.join(tmp, 'target.txt');
    await writeFile(target, 'original');
    await symlink(target, path.join(tmp, 'file.ts'));
    await writeFilesInside(tmp, [{ path: 'file.ts', content: 'new' }]);
    expect(await readFile(target, 'utf8')).toBe('original');
    expect(await readFile(path.join(tmp, 'file.ts'), 'utf8')).toBe('new');
  });
});

describe('copyTemplate', () => {
  it('copies the template without node_modules, .git or dist', async () => {
    const src = path.join(tmp, 'src');
    await mkdir(path.join(src, 'node_modules/x'), { recursive: true });
    await mkdir(path.join(src, 'src'), { recursive: true });
    await writeFile(path.join(src, 'package.json'), '{}');
    await writeFile(path.join(src, 'src/server.ts'), '');
    await writeFile(path.join(src, 'node_modules/x/index.js'), '');
    const dest = path.join(tmp, 'dest');
    await copyTemplate(src, dest);
    await expect(stat(path.join(dest, 'src/server.ts'))).resolves.toBeTruthy();
    await expect(stat(path.join(dest, 'node_modules'))).rejects.toThrow();
  });
});

describe('collectFilesInside', () => {
  const limits = { maxFiles: 3, maxFileBytes: 100, maxTotalBytes: 1000, maxDepth: 2 };

  it('reads regular files under the folder, skipping symlinks, odd names, big files and node_modules', async () => {
    await mkdir(path.join(tmp, 'tests', 'support'), { recursive: true });
    await mkdir(path.join(tmp, 'tests', 'node_modules'), { recursive: true });
    await writeFile(path.join(tmp, 'tests', 'a.test.ts'), 'a');
    await writeFile(path.join(tmp, 'tests', 'support', 'api.ts'), 'api');
    await writeFile(path.join(tmp, 'tests', 'big.test.ts'), 'x'.repeat(200));
    await writeFile(path.join(tmp, 'tests', 'we ird.ts'), 'w');
    await writeFile(path.join(tmp, 'tests', 'node_modules', 'm.js'), 'm');
    await symlink('/etc/hosts', path.join(tmp, 'tests', 'hosts.test.ts'));
    const { files, skipped } = await collectFilesInside(tmp, 'tests', limits);
    expect(files).toEqual([
      { path: 'a.test.ts', content: 'a' },
      { path: 'support/api.ts', content: 'api' },
    ]);
    expect(skipped).toBe(4);
  });

  it('returns nothing when the folder is missing or is a symlink', async () => {
    expect(await collectFilesInside(tmp, 'tests', limits)).toEqual({ files: [], skipped: 0 });
    await symlink('/etc', path.join(tmp, 'tests'));
    expect(await collectFilesInside(tmp, 'tests', limits)).toEqual({ files: [], skipped: 0 });
  });
});
