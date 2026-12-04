import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { HIREMIND_CONFIG_MAX_BYTES, type GeneratedOrgRepoChallenge } from '@hiremind/shared';
import { buildTar, buildTarball, paxRecord, repoTarball } from '../../test/tar-builder.js';
import { parseHiremindConfig } from './hiremind-yml.js';
import { loadSampleOrgRepoChallenge } from './org-repo-snapshot.service.js';
import { validateOrgRepoChallenge, validateReferenceWrites } from './reference-files.js';
import { buildRepoContext, contextPriority, isExcludedFromContext } from './repo-context.js';
import { extractTarball, isSafeRepoPath, SnapshotError, type SnapshotEntry } from './tarball.js';

const VALID_YML = [
  'version: 1',
  'runtime: node22',
  'install: npm ci',
  'start: npm start',
  'port: 3000',
  'health: /health',
].join('\n');

function snapshotError(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof SnapshotError) return error.code;
    throw error;
  }
  throw new Error('expected a SnapshotError');
}

describe('parseHiremindConfig', () => {
  it('accepts a valid file', () => {
    const result = parseHiremindConfig(VALID_YML);
    expect(result).toEqual({
      ok: true,
      config: {
        version: 1,
        runtime: 'node22',
        install: 'npm ci',
        start: 'npm start',
        port: 3000,
        health: '/health',
      },
    });
  });

  it('reports a missing file', () => {
    expect(parseHiremindConfig(null)).toEqual({ ok: false, issues: [{ code: 'missing_config' }] });
  });

  it('rejects files over the size cap', () => {
    const result = parseHiremindConfig(`${VALID_YML}\n#${'x'.repeat(HIREMIND_CONFIG_MAX_BYTES)}`);
    expect(result.ok).toBe(false);
  });

  it.each([
    ['anchors and aliases', `${VALID_YML}\nx: &a [1]\ny: *a`],
    ['custom tags', `${VALID_YML}\nx: !!js/function "return 1"`],
    ['duplicate keys', `${VALID_YML}\nport: 4000`],
    ['broken YAML', 'version: [1'],
    ['a scalar document', 'just text'],
    ['a list document', '- a\n- b'],
  ])('rejects %s', (_label, raw) => {
    const result = parseHiremindConfig(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.code).toBe('invalid_config');
  });

  it('reports an unsupported runtime with its own code', () => {
    const result = parseHiremindConfig(VALID_YML.replace('node22', 'ruby3'));
    expect(result).toEqual({
      ok: false,
      issues: [{ code: 'unsupported_runtime', runtime: 'ruby3' }],
    });
  });

  it('rejects unknown keys and bad values with their paths', () => {
    const result = parseHiremindConfig(`${VALID_YML.replace('3000', '80')}\nextra: 1`);
    expect(result.ok).toBe(false);
    if (!result.ok && result.issues[0]?.code === 'invalid_config') {
      const paths = result.issues[0].issues.map((i) => i.path.join('.'));
      expect(paths).toContain('port');
    }
  });

  it('rejects a workdir that escapes the repo', () => {
    expect(parseHiremindConfig(`${VALID_YML}\nworkdir: ../etc`).ok).toBe(false);
  });
});

describe('extractTarball', () => {
  it('strips the GitHub root folder, skips .git and keeps the executable bit', () => {
    const gz = buildTarball([
      { name: 'pax_global_header', type: 'g', content: paxRecord('comment', 'a'.repeat(40)) },
      { name: 'acme-api-abc/', type: '5' },
      { name: 'acme-api-abc/src/', type: '5' },
      { name: 'acme-api-abc/src/index.ts', content: 'export {};' },
      { name: 'acme-api-abc/run.sh', content: '#!/bin/sh', mode: 0o755 },
      { name: 'acme-api-abc/.git/config', content: 'x' },
    ]);
    const entries = extractTarball(gz);
    expect(entries.map((e) => e.path)).toEqual(['src/index.ts', 'run.sh']);
    expect(entries[0]?.content.toString()).toBe('export {};');
    expect(entries[0]?.executable).toBe(false);
    expect(entries[1]?.executable).toBe(true);
  });

  it('uses the pax path for long names', () => {
    const long = `acme-api-abc/${'d'.repeat(120)}/file.ts`;
    const gz = buildTarball([
      { name: 'acme-api-abc/', type: '5' },
      { name: 'PaxHeader', type: 'x', content: paxRecord('path', long) },
      { name: 'truncated', content: 'ok' },
    ]);
    expect(extractTarball(gz).map((e) => e.path)).toEqual([`${'d'.repeat(120)}/file.ts`]);
  });

  it('drops symlinks and hardlinks instead of materializing them', () => {
    const gz = buildTarball([
      { name: 'acme-api-abc/', type: '5' },
      { name: 'acme-api-abc/link', type: '2', linkName: '/etc/passwd' },
      { name: 'acme-api-abc/hard', type: '1', linkName: 'acme-api-abc/a.ts' },
      { name: 'acme-api-abc/a.ts', content: 'a' },
    ]);
    expect(extractTarball(gz).map((e) => e.path)).toEqual(['a.ts']);
  });

  it.each([
    ['path traversal', [{ name: 'acme-api-abc/../../etc/passwd', content: 'x' }]],
    ['an absolute path', [{ name: '/etc/passwd', content: 'x' }]],
    [
      'a second root',
      [
        { name: 'acme-api-abc/a.ts', content: 'a' },
        { name: 'other/b.ts', content: 'b' },
      ],
    ],
    ['a device', [{ name: 'acme-api-abc/dev', type: '3' }]],
    [
      'a duplicate file',
      [
        { name: 'acme-api-abc/a.ts', content: 'a' },
        { name: 'acme-api-abc/a.ts', content: 'b' },
      ],
    ],
    ['a backslash', [{ name: 'acme-api-abc/a\\b.ts', content: 'a' }]],
  ])('rejects %s as unsafe', (_label, entries) => {
    expect(snapshotError(() => extractTarball(buildTarball(entries)))).toBe('unsafe_entry');
  });

  it('rejects archives over the extracted-bytes cap (zip bomb)', () => {
    const gz = repoTarball({ 'big.txt': 'a'.repeat(200_000) });
    expect(gz.length).toBeLessThan(5_000);
    expect(snapshotError(() => extractTarball(gz, { maxExtractedBytes: 100_000 }))).toBe(
      'too_large',
    );
  });

  it('rejects archives over the file-count cap', () => {
    const files = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [`f${String(i)}.ts`, 'x']),
    );
    expect(snapshotError(() => extractTarball(repoTarball(files), { maxFiles: 5 }))).toBe(
      'too_many_files',
    );
  });

  it('rejects corrupt archives (bad gzip, bad checksum, truncated data)', () => {
    expect(snapshotError(() => extractTarball(Buffer.from('not gzip')))).toBe('corrupt');
    const tar = buildTar([{ name: 'acme-api-abc/a.ts', content: 'abc' }]);
    const badSum = Buffer.from(tar);
    badSum[0] = 'z'.charCodeAt(0);
    expect(snapshotError(() => extractTarball(gzipSync(badSum)))).toBe('corrupt');
    const big = buildTar([{ name: 'acme-api-abc/a.ts', content: 'a'.repeat(2000) }]);
    expect(snapshotError(() => extractTarball(gzipSync(big.subarray(0, 1024))))).toBe('corrupt');
  });
});

describe('isSafeRepoPath', () => {
  it.each(['src/a.ts', 'README.md', 'a/b/c/d.json'])('accepts %s', (p) => {
    expect(isSafeRepoPath(p)).toBe(true);
  });
  it.each(['', '/a', 'a/../b', './a', 'a//b', 'a\\b', 'a\nb', `${'a'.repeat(256)}/b`])(
    'rejects %j',
    (p) => {
      expect(isSafeRepoPath(p)).toBe(false);
    },
  );
});

function entry(path: string, content: string | Buffer): SnapshotEntry {
  return {
    path,
    content: Buffer.isBuffer(content) ? content : Buffer.from(content),
    executable: false,
  };
}

describe('buildRepoContext', () => {
  it('prioritizes hiremind.yml, README, manifests and API files', () => {
    expect(contextPriority('hiremind.yml')).toBeGreaterThan(contextPriority('README.md'));
    expect(contextPriority('README.md')).toBeGreaterThan(contextPriority('package.json'));
    expect(contextPriority('package.json')).toBeGreaterThan(contextPriority('src/routes/users.ts'));
    expect(contextPriority('src/routes/users.ts')).toBeGreaterThan(contextPriority('src/lib/x.ts'));
    expect(contextPriority('src/lib/x.ts')).toBeGreaterThan(contextPriority('test/x.test.ts'));
    expect(contextPriority('logo.png')).toBe(0);
  });

  it('excludes lockfiles, vendored and generated folders', () => {
    expect(isExcludedFromContext('pnpm-lock.yaml')).toBe(true);
    expect(isExcludedFromContext('node_modules/x/index.js')).toBe(true);
    expect(isExcludedFromContext('dist/main.js')).toBe(true);
    expect(isExcludedFromContext('app.min.js')).toBe(true);
    expect(isExcludedFromContext('src/app.ts')).toBe(false);
  });

  it('stays inside the byte budget and skips binary and oversized files', () => {
    const entries = [
      entry('hiremind.yml', VALID_YML),
      entry('README.md', '# Acme'),
      entry('package.json', '{}'),
      entry('logo.png', Buffer.from([0x89, 0x50, 0x00, 0x01])),
      entry('src/huge.ts', 'x'.repeat(20_000)),
      ...Array.from({ length: 40 }, (_, i) =>
        entry(`src/routes/r${String(i)}.ts`, 'y'.repeat(2_000)),
      ),
      entry('pnpm-lock.yaml', 'lock'),
    ];
    const context = buildRepoContext(entries, { totalBytes: 20_000, fileBytes: 12_000 });
    expect(context.bytes).toBeLessThanOrEqual(20_000);
    const paths = context.files.map((f) => f.path);
    expect(paths.slice(0, 3)).toEqual(['hiremind.yml', 'README.md', 'package.json']);
    expect(paths).not.toContain('logo.png');
    expect(paths).not.toContain('src/huge.ts');
    expect(paths).not.toContain('pnpm-lock.yaml');
    expect(context.tree).not.toContain('pnpm-lock.yaml');
    expect(context.omitted).toBe(entries.length - context.files.length);
    expect(context.totalFiles).toBe(entries.length);
  });

  it('truncates a large tree with a marker', () => {
    const entries = Array.from({ length: 500 }, (_, i) => entry(`src/f${String(i)}.ts`, 'x'));
    const context = buildRepoContext(entries, { totalBytes: 5_000, treeBytes: 1_000 });
    expect(Buffer.byteLength(context.tree)).toBeLessThan(1_100);
    expect(context.tree).toMatch(/more files\)\n$/);
  });

  it('uses the default 60 KB budget', () => {
    const entries = Array.from({ length: 200 }, (_, i) =>
      entry(`src/m${String(i)}.ts`, 'z'.repeat(10_000)),
    );
    expect(buildRepoContext(entries).bytes).toBeLessThanOrEqual(60 * 1024);
  });
});

describe('validateReferenceWrites', () => {
  const snapshot = ['src/app.ts', 'src/routes/users.ts', 'package.json', 'README.md'];

  it('accepts new files and overwrites of existing files', () => {
    expect(
      validateReferenceWrites(
        [
          { path: 'src/app.ts', content: 'x' },
          { path: 'src/routes/orders.ts', content: 'y' },
        ],
        snapshot,
      ),
    ).toEqual([]);
  });

  it.each([
    ['../escape.ts'],
    ['/abs.ts'],
    ['.git/config'],
    ['.github/workflows/x.yml'],
    ['hiremind.yml'],
  ])('rejects the forbidden path %s', (path) => {
    expect(validateReferenceWrites([{ path, content: 'x' }], snapshot)).toHaveLength(1);
  });

  it('rejects repeated paths, vendored files, directory replacement and nesting under files', () => {
    const errors = validateReferenceWrites(
      [
        { path: 'src/a.ts', content: '1' },
        { path: 'SRC/A.ts', content: '2' },
        { path: 'node_modules/x/index.js', content: '3' },
        { path: 'src/routes', content: '4' },
        { path: 'package.json/evil.ts', content: '5' },
      ],
      snapshot,
    );
    expect(errors.join('\n')).toMatch(/more than once/);
    expect(errors.join('\n')).toMatch(/off limits/);
    expect(errors.join('\n')).toMatch(/replace a directory/);
    expect(errors.join('\n')).toMatch(/nested under the existing file/);
  });
});

describe('validateOrgRepoChallenge', () => {
  it('accepts the deterministic F4.6 sample', async () => {
    const sample = await loadSampleOrgRepoChallenge();
    expect(validateOrgRepoChallenge(sample)).toEqual([]);
  });

  it('rejects unsafe or unmapped hidden tests', async () => {
    const sample = await loadSampleOrgRepoChallenge();
    const broken: GeneratedOrgRepoChallenge = {
      ...sample,
      hiddenTests: [
        {
          path: 'evil.ts',
          content: [
            "import { readFileSync } from 'node:fs';",
            "const url = 'http://example.com';",
            "it('no tag', () => {});",
            "it('[HU-9][AC-1] unknown', () => {});",
            'process.env.SECRET;',
          ].join('\n'),
        },
      ],
    };
    const errors = validateOrgRepoChallenge(broken).join('\n');
    expect(errors).toMatch(/must be named like/);
    expect(errors).toMatch(/file system/);
    expect(errors).toMatch(/hard-coded URL/);
    expect(errors).toMatch(/must start with \[HU-n\]\[AC-m\]/);
    expect(errors).toMatch(/unknown criterion/);
    expect(errors).toMatch(/CHALLENGE_BASE_URL/);
    expect(errors).toMatch(/another environment variable/);
    expect(errors).toMatch(/has no hidden test/);
  });
});
