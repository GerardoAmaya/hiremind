import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UnsafePathError } from './fs-safe.js';
import {
  inHiddenDir,
  OWN_REPORT_MOUNT,
  ownTestsArgs,
  prepareMountPoint,
  readJunitReports,
  restoreHiddenTests,
} from './own-tests.js';
import { RunFailure } from './run-common.js';
import { entry, pax, tarGz } from './testing/tar.js';

const LIMITS = { maxExtractedBytes: 10 * 1024 * 1024, maxFiles: 100 };
const SHA = 'a'.repeat(40);
const identity = (t: string): string => t;

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'hm-own-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** Tarball del commit fijado de la empresa: app + tests ocultos. */
function companyTarball(...extra: Buffer[]): Buffer {
  return tarGz(
    pax({ comment: SHA }, 'g'),
    entry('acme-shop-aaaaaaa/', '', { type: '5' }),
    entry('acme-shop-aaaaaaa/hiremind.yml', 'version: 1\n'),
    entry('acme-shop-aaaaaaa/src/app.js', 'app'),
    entry('acme-shop-aaaaaaa/hiremind-tests/', '', { type: '5' }),
    entry('acme-shop-aaaaaaa/hiremind-tests/orders.test.mjs', 'test("HU-1 AC-1 x")'),
    entry('acme-shop-aaaaaaa/hiremind-tests-not/other.txt', 'not hidden'),
    ...extra,
  );
}

describe('inHiddenDir', () => {
  it('matches the directory and its children only', () => {
    expect(inHiddenDir('hiremind-tests', 'hiremind-tests')).toBe(true);
    expect(inHiddenDir('hiremind-tests/a/b.js', 'hiremind-tests')).toBe(true);
    expect(inHiddenDir('hiremind-tests-not/x', 'hiremind-tests')).toBe(false);
    expect(inHiddenDir('src/hiremind-tests/x', 'hiremind-tests')).toBe(false);
  });
});

describe('restoreHiddenTests', () => {
  it('extracts only the hidden directory from the company tarball', async () => {
    const dest = path.join(tmp, 'own');
    const res = await restoreHiddenTests(companyTarball(), 'hiremind-tests', dest, LIMITS, SHA);
    expect(res).toEqual({ hostDir: path.join(dest, 'hiremind-tests'), files: 1 });
    expect(await readdir(dest)).toEqual(['hiremind-tests']);
    expect(await readFile(path.join(res.hostDir, 'orders.test.mjs'), 'utf8')).toContain('HU-1');
  });

  it('still validates every entry: traversal outside the hidden dir rejects the tarball', async () => {
    const evil = companyTarball(entry('acme-shop-aaaaaaa/../../escape.txt', 'x'));
    await expect(
      restoreHiddenTests(evil, 'hiremind-tests', path.join(tmp, 'own'), LIMITS, SHA),
    ).rejects.toThrow(UnsafePathError);
    expect(await lstat(path.join(tmp, '..', 'escape.txt')).catch(() => null)).toBeNull();
  });

  it('never materializes a symlink inside the hidden dir', async () => {
    const withLink = companyTarball(
      entry('acme-shop-aaaaaaa/hiremind-tests/passwd', '', { type: '2' }),
    );
    const res = await restoreHiddenTests(
      withLink,
      'hiremind-tests',
      path.join(tmp, 'own'),
      LIMITS,
      SHA,
    );
    expect(await readdir(res.hostDir)).toEqual(['orders.test.mjs']);
  });

  it('fails with a clear message when the directory is missing at the commit', async () => {
    await expect(
      restoreHiddenTests(companyTarball(), 'qa-tests', path.join(tmp, 'own'), LIMITS, SHA),
    ).rejects.toThrow(RunFailure);
  });

  it('rejects a tarball of another commit', async () => {
    await expect(
      restoreHiddenTests(
        companyTarball(),
        'hiremind-tests',
        path.join(tmp, 'own'),
        LIMITS,
        'b'.repeat(40),
      ),
    ).rejects.toThrow(/commit_mismatch/);
  });
});

describe('prepareMountPoint', () => {
  it('removes what the candidate put in the hidden dir and leaves an empty real directory', async () => {
    const ws = path.join(tmp, 'ws');
    await mkdir(path.join(ws, 'tests', 'hidden'), { recursive: true });
    await writeFile(path.join(ws, 'tests', 'hidden', 'fake.test.mjs'), 'always pass');
    const target = await prepareMountPoint(ws, 'tests/hidden');
    expect(target).toBe(path.join(ws, 'tests', 'hidden'));
    expect(await readdir(target)).toEqual([]);
  });

  it('replaces a symlinked ancestor or mount point without touching its target', async () => {
    const ws = path.join(tmp, 'ws');
    const outside = path.join(tmp, 'outside');
    await mkdir(ws, { recursive: true });
    await mkdir(outside);
    await writeFile(path.join(outside, 'keep.txt'), 'keep');
    // Ancestro symlink hacia fuera del workspace.
    await symlink(outside, path.join(ws, 'tests'));
    const target = await prepareMountPoint(ws, 'tests/hidden');
    expect((await lstat(path.join(ws, 'tests'))).isSymbolicLink()).toBe(false);
    expect(await readdir(target)).toEqual([]);
    expect(await readFile(path.join(outside, 'keep.txt'), 'utf8')).toBe('keep');
    expect(await readdir(outside)).toEqual(['keep.txt']);

    // El propio punto de montaje como symlink.
    await rm(target, { recursive: true });
    await symlink(outside, target);
    await prepareMountPoint(ws, 'tests/hidden');
    expect((await lstat(target)).isDirectory()).toBe(true);
    expect(await readdir(outside)).toEqual(['keep.txt']);
  });

  it('replaces a regular file in the way and rejects unsafe paths', async () => {
    const ws = path.join(tmp, 'ws');
    await mkdir(ws);
    await writeFile(path.join(ws, 'tests'), 'file');
    await prepareMountPoint(ws, 'tests/hidden');
    expect((await lstat(path.join(ws, 'tests'))).isDirectory()).toBe(true);
    await expect(prepareMountPoint(ws, '../x')).rejects.toThrow(UnsafePathError);
    await expect(prepareMountPoint(ws, '/etc')).rejects.toThrow(UnsafePathError);
  });
});

describe('ownTestsArgs', () => {
  it('runs `test` as one argv element on the internal network with the tests read-only', () => {
    const args = ownTestsArgs(
      { workspace: '/w', home: '/h', image: 'img:1', hostUser: '1001:1001', workdir: 'api' },
      {
        name: 'hm-x-tests',
        network: 'hm-x-net',
        baseUrl: 'http://challenge-app:3000',
        plan: {
          hostDir: '/t/own/hiremind-tests',
          dir: 'hiremind-tests',
          command: 'npm test; echo "$(id)"',
          reportDir: '/t/report',
          redact: identity,
        },
      },
    );
    expect(args.slice(-4)).toEqual(['img:1', 'sh', '-c', 'npm test; echo "$(id)"']);
    expect(args).toContain('--read-only');
    expect(args[args.indexOf('--network') + 1]).toBe('hm-x-net');
    expect(args).toContain('/t/own/hiremind-tests:/app/hiremind-tests:ro');
    expect(args).toContain(`/t/report:${OWN_REPORT_MOUNT}`);
    expect(args).toContain(`HIREMIND_REPORT_DIR=${OWN_REPORT_MOUNT}`);
    expect(args).toContain('CHALLENGE_BASE_URL=http://challenge-app:3000');
    expect(args[args.indexOf('-w') + 1]).toBe('/app/api');
    expect(args).toContain('ALL');
    expect(args).not.toContain('bridge');
  });
});

describe('readJunitReports', () => {
  const xml = (name: string): string =>
    `<testsuite><testcase name="${name}" time="0.1"/></testsuite>`;

  it('merges every *.xml in the report dir (tagged first)', async () => {
    const dir = path.join(tmp, 'report');
    await mkdir(dir);
    await writeFile(path.join(dir, 'a.xml'), xml('helper'));
    await writeFile(path.join(dir, 'b.xml'), xml('HU-1 AC-1 ok'));
    await writeFile(path.join(dir, 'notes.txt'), 'ignored');
    const cases = await readJunitReports(dir, identity);
    expect(cases.map((c) => c.name)).toEqual(['HU-1 AC-1 ok', 'helper']);
  });

  it('fails as tests_unreadable without a report, with a symlinked report or a broken one', async () => {
    const dir = path.join(tmp, 'report');
    await mkdir(dir);
    await expect(readJunitReports(dir, identity)).rejects.toMatchObject({
      code: 'tests_unreadable',
    });
    await writeFile(path.join(tmp, 'secret.xml'), xml('HU-1 AC-1 leak'));
    await symlink(path.join(tmp, 'secret.xml'), path.join(dir, 'junit.xml'));
    await expect(readJunitReports(dir, identity)).rejects.toMatchObject({
      code: 'tests_unreadable',
    });
    await rm(path.join(dir, 'junit.xml'));
    await writeFile(path.join(dir, 'junit.xml'), '<!DOCTYPE x><testsuite/>');
    await expect(readJunitReports(dir, identity)).rejects.toMatchObject({
      code: 'tests_unreadable',
    });
  });
});
