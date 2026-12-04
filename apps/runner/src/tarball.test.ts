import { lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UnsafePathError } from './fs-safe.js';
import { execArgs } from './process.js';
import { ArchiveError, extractRepoTarball, parsePax } from './tarball.js';

/** Arma una entrada tar ustar (cabecera + datos rellenos a 512). */
function entry(
  name: string,
  data: string | Buffer = '',
  opts: { type?: string; mode?: number; prefix?: string } = {},
): Buffer {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0, 'utf8');
  h.write(`${(opts.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100, 'ascii');
  h.write('0000000\0', 108, 'ascii');
  h.write('0000000\0', 116, 'ascii');
  h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  h.write('00000000000\0', 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write(opts.type ?? '0', 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  if (opts.prefix) h.write(opts.prefix, 345, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([h, body, pad]);
}

function pax(records: Record<string, string>, type: 'x' | 'g'): Buffer {
  const lines = Object.entries(records).map(([k, v]) => {
    const rest = ` ${k}=${v}\n`;
    let len = rest.length + 1;
    while (`${String(len)}${rest}`.length !== len) len = `${String(len)}${rest}`.length;
    return `${String(len)}${rest}`;
  });
  return entry('pax_header', lines.join(''), { type });
}

function tarGz(...entries: Buffer[]): Buffer {
  return gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}

const LIMITS = { maxExtractedBytes: 10 * 1024 * 1024, maxFiles: 100 };
const SHA = 'c'.repeat(40);

let tmp: string;
let dest: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'hm-tar-'));
  dest = path.join(tmp, 'ws');
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('extractRepoTarball', () => {
  it('strips the root directory, keeps only the exec bit and reads the pax commit', async () => {
    const gz = tarGz(
      pax({ comment: SHA }, 'g'),
      entry('acme-repo-ccccccc/', '', { type: '5', mode: 0o775 }),
      entry('acme-repo-ccccccc/hiremind.yml', 'version: 1\n'),
      entry('acme-repo-ccccccc/mvnw', '#!/bin/sh\n', { mode: 0o4755 }),
      entry('acme-repo-ccccccc/src/[id] page.ts', 'x'),
      pax({ path: `acme-repo-ccccccc/${'deep/'.repeat(30)}file.txt` }, 'x'),
      entry('ignored-short-name', 'long'),
      entry('main.py', 'print(1)\n', { prefix: 'acme-repo-ccccccc/app' }),
    );
    const res = await extractRepoTarball(gz, dest, LIMITS, SHA);
    expect(res).toEqual({ files: 5, bytes: 11 + 10 + 1 + 4 + 9, skippedLinks: 0, commit: SHA });
    expect(await readFile(path.join(dest, 'hiremind.yml'), 'utf8')).toBe('version: 1\n');
    expect((await stat(path.join(dest, 'mvnw'))).mode & 0o7777).toBe(0o755);
    expect((await stat(path.join(dest, 'hiremind.yml'))).mode & 0o7777).toBe(0o644);
    expect(await readFile(path.join(dest, 'src', '[id] page.ts'), 'utf8')).toBe('x');
    expect(
      await readFile(
        path.join(dest, ...Array.from({ length: 30 }, () => 'deep'), 'file.txt'),
        'utf8',
      ),
    ).toBe('long');
    expect(await readFile(path.join(dest, 'app', 'main.py'), 'utf8')).toBe('print(1)\n');
  });

  it('never materializes symlinks or hardlinks', async () => {
    const gz = tarGz(
      entry('r/link', '', { type: '2' }),
      entry('r/hard', '', { type: '1' }),
      entry('r/ok.txt', 'ok'),
    );
    const res = await extractRepoTarball(gz, dest, LIMITS);
    expect(res.skippedLinks).toBe(2);
    expect((await readdir(dest)).sort()).toEqual(['ok.txt']);
  });

  it('rejects traversal, absolute names and odd segments', async () => {
    for (const name of ['r/../../escape.txt', '/etc/passwd', 'r/a/../../x', 'r/con:x', '../x/y']) {
      await expect(
        extractRepoTarball(
          tarGz(entry(name, 'x')),
          path.join(tmp, `d${String(Math.random())}`),
          LIMITS,
        ),
        name,
      ).rejects.toThrow(UnsafePathError);
    }
    const viaPax = tarGz(pax({ path: 'r/../../evil' }, 'x'), entry('r/fine', 'x'));
    await expect(extractRepoTarball(viaPax, dest, LIMITS)).rejects.toThrow(UnsafePathError);
    expect(await lstat(path.join(tmp, 'evil')).catch(() => null)).toBeNull();
  });

  it('rejects devices, FIFOs, multiple roots and duplicates', async () => {
    for (const type of ['3', '4', '6']) {
      await expect(
        extractRepoTarball(tarGz(entry('r/dev', '', { type })), path.join(tmp, type), LIMITS),
      ).rejects.toThrow(/special_entry/);
    }
    await expect(
      extractRepoTarball(tarGz(entry('a/x', '1'), entry('b/y', '2')), path.join(tmp, 'm'), LIMITS),
    ).rejects.toThrow(/multiple_roots/);
    await expect(
      extractRepoTarball(tarGz(entry('a/x', '1'), entry('a/x', '2')), path.join(tmp, 'd'), LIMITS),
    ).rejects.toThrow(/duplicate_entry/);
  });

  it('enforces the extracted size (gzip bomb), the file count and the checksum', async () => {
    const bomb = tarGz(entry('r/zeros', Buffer.alloc(4 * 1024 * 1024)));
    expect(bomb.length).toBeLessThan(64 * 1024);
    await expect(
      extractRepoTarball(bomb, dest, { maxExtractedBytes: 1024 * 1024, maxFiles: 10 }),
    ).rejects.toThrow(/too_large/);
    const many = tarGz(...Array.from({ length: 4 }, (_, i) => entry(`r/f${String(i)}`, 'x')));
    await expect(
      extractRepoTarball(many, path.join(tmp, 'n'), { ...LIMITS, maxFiles: 3 }),
    ).rejects.toThrow(/too_many_files/);
    const broken = entry('r/x', 'x');
    broken[0] = 0x51;
    await expect(
      extractRepoTarball(
        gzipSync(Buffer.concat([broken, Buffer.alloc(1024)])),
        path.join(tmp, 'c'),
        LIMITS,
      ),
    ).rejects.toThrow(/checksum/);
    await expect(
      extractRepoTarball(Buffer.from('not gzip'), path.join(tmp, 'g'), LIMITS),
    ).rejects.toThrow(ArchiveError);
  });

  it('rejects a tarball whose pax commit is not the requested one', async () => {
    const gz = tarGz(pax({ comment: SHA }, 'g'), entry('r/x', 'x'));
    await expect(extractRepoTarball(gz, dest, LIMITS, 'd'.repeat(40))).rejects.toThrow(
      /commit_mismatch/,
    );
  });

  it('reads a real `git archive` tarball (the format GitHub serves)', async () => {
    const repo = path.join(tmp, 'repo');
    await mkdir(path.join(repo, 'src'), { recursive: true });
    await writeFile(path.join(repo, 'hiremind.yml'), 'version: 1\n');
    await writeFile(path.join(repo, 'src', 'app.js'), 'export {};\n');
    await writeFile(path.join(repo, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
    const env = {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'a',
      GIT_AUTHOR_EMAIL: 'a@example.com',
      GIT_COMMITTER_NAME: 'a',
      GIT_COMMITTER_EMAIL: 'a@example.com',
    };
    const git = async (...args: string[]) => {
      const res = await execArgs('git', ['-C', repo, ...args], { timeoutMs: 20_000, env });
      if (res.code !== 0) throw new Error(res.stderr);
      return res.stdout.trim();
    };
    await git('init', '--quiet');
    await git('add', '-A');
    await git('commit', '--quiet', '-m', 'init');
    const sha = await git('rev-parse', 'HEAD');
    const out = path.join(tmp, 'a.tar.gz');
    await git(
      'archive',
      '--format=tar.gz',
      `--prefix=acme-repo-${sha.slice(0, 7)}/`,
      '-o',
      out,
      sha,
    );
    const res = await extractRepoTarball(await readFile(out), dest, LIMITS, sha);
    expect(res).toMatchObject({ files: 3, commit: sha, skippedLinks: 0 });
    expect(await readFile(path.join(dest, 'src', 'app.js'), 'utf8')).toBe('export {};\n');
    expect((await stat(path.join(dest, 'run.sh'))).mode & 0o111).not.toBe(0);
  });
});

describe('parsePax', () => {
  it('parses records and rejects malformed lengths', () => {
    expect(parsePax(Buffer.from('12 path=abc\n'))).toEqual(new Map([['path', 'abc']]));
    expect(() => parsePax(Buffer.from('99 path=abc\n'))).toThrow(/pax_record/);
  });
});
