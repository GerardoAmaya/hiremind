import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { staticSignalsSchema } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanSubject, collectCommits, normalizeDate, parseNumstat } from './commits.js';
import { execArgs } from './process.js';
import { createRedactor } from './redact.js';
import { gitEnv } from './workspace.js';

const redact = createRedactor([]);
const env: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'C',
  GIT_AUTHOR_EMAIL: 'c@example.com',
  GIT_COMMITTER_NAME: 'C',
  GIT_COMMITTER_EMAIL: 'c@example.com',
};

let dir: string;
const git = async (args: string[], extra: NodeJS.ProcessEnv = {}): Promise<string> => {
  const res = await execArgs('git', ['-C', dir, ...args], {
    timeoutMs: 10_000,
    env: { ...env, ...extra },
  });
  if (res.code !== 0) throw new Error(res.stderr);
  return res.stdout.trim();
};

describe('collectCommits (real git)', () => {
  let base = '';
  let head = '';
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'hm-commits-'));
    await git(['init', '--quiet']);
    await writeFile(path.join(dir, 'a.txt'), 'one\n');
    await git(['add', '-A']);
    await git(['commit', '--quiet', '-m', 'chore: challenge']);
    base = await git(['rev-parse', 'HEAD']);
    await writeFile(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n');
    await writeFile(path.join(dir, 'b.txt'), 'b\n');
    await git(['add', '-A']);
    // Mensaje hostil: separadores, control y una sustitución de shell que nunca debe ejecutarse.
    await git(
      ['commit', '--quiet', '-m', 'feat: add b $(touch pwned)\x1e\t`id`', '-m', 'body line'],
      {
        GIT_AUTHOR_DATE: '2026-12-03T10:00:00-06:00',
      },
    );
    await writeFile(path.join(dir, 'a.txt'), 'one\n');
    await git(['commit', '--quiet', '-am', 'fix: trim']);
    head = await git(['rev-parse', 'HEAD']);
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('lists baseSha..sha oldest first with stats, capped subjects and body length', async () => {
    const sig = await collectCommits(dir, {
      sha: head,
      baseSha: base,
      env: gitEnv(env, undefined),
      signal: new AbortController().signal,
      redact,
    });
    expect(staticSignalsSchema.parse({ commits: sig })).toBeTruthy();
    expect(sig.total).toBe(2);
    expect(sig.items.map((i) => i.subject)).toEqual([
      'feat: add b $(touch pwned)  `id`',
      'fix: trim',
    ]);
    expect(sig.items[0]).toMatchObject({
      additions: 3,
      deletions: 0,
      filesChanged: 2,
      bodyLength: 9,
    });
    expect(sig.items[0]?.authoredAt).toBe('2026-12-03T10:00:00-06:00');
    expect(sig.items[1]).toMatchObject({ additions: 0, deletions: 2, filesChanged: 1 });
    expect(sig.items[1]?.sha).toBe(head);
  });

  it('without baseSha lists the whole history', async () => {
    const sig = await collectCommits(dir, {
      sha: head,
      env: gitEnv(env, undefined),
      signal: new AbortController().signal,
      redact,
    });
    expect(sig.total).toBe(3);
  });

  it('fails (caller marks error) when the base commit is unknown', async () => {
    await expect(
      collectCommits(dir, {
        sha: head,
        baseSha: 'f'.repeat(40),
        env: gitEnv(env, undefined),
        signal: new AbortController().signal,
        redact,
      }),
    ).rejects.toThrow(/git_rev-list_failed/);
  });
});

describe('helpers', () => {
  it('cleanSubject strips control and bidi characters, masks secrets and caps at 200', () => {
    const aws = ['AKIA', 'Q7ZK3M9X2B4N6P8R'].join('');
    expect(cleanSubject('a‮b\u0007c\nsecond', redact)).toBe('a b c');
    expect(cleanSubject(`chore: ${aws}`, redact)).toBe('chore: [REDACTED]');
    expect(cleanSubject('x'.repeat(500), redact)).toHaveLength(200);
  });

  it('normalizeDate falls back to epoch UTC and rejects garbage', () => {
    expect(normalizeDate('2026-12-03T10:00:00-06:00', '0')).toBe('2026-12-03T10:00:00-06:00');
    expect(normalizeDate('2026-12-03T10:00:00+99:00', '0')).toBe('1970-01-01T00:00:00.000Z');
    expect(normalizeDate('bad', 'bad')).toBeNull();
  });

  it('parseNumstat counts binaries as files without lines', () => {
    const sha = 'a'.repeat(40);
    const stats = parseNumstat(`\0${sha}\n\n1\t2\tsrc/a.ts\n-\t-\timg.png\n`);
    expect(stats.get(sha)).toEqual({ additions: 1, deletions: 2, filesChanged: 2 });
  });
});
