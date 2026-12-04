import { describe, expect, it } from 'vitest';
import { baseFetchStep, gitEnv, gitSteps, templateDir } from './workspace.js';

const TOKEN = 'ghs_abcdefghijklmnopqrstuvwxyz0123456789';

describe('gitSteps', () => {
  it('fetches exactly the requested SHA, shallow, without the token in any argument', () => {
    const sha = 'f'.repeat(40);
    const steps = gitSteps('hiremind-challenges/c-1', sha, '/tmp/ws');
    expect(steps[1]).toEqual([
      '-C',
      '/tmp/ws',
      'fetch',
      '--quiet',
      '--depth',
      '1',
      '--no-tags',
      '--no-recurse-submodules',
      'https://github.com/hiremind-challenges/c-1.git',
      sha,
    ]);
    expect(steps[2]).toEqual(['-C', '/tmp/ws', 'checkout', '--quiet', '--detach', sha]);
    expect(steps.flat().join(' ')).not.toContain(TOKEN);
  });

  it('GRADE fetches history (depth) and the base commit separately', () => {
    const sha = 'f'.repeat(40);
    const steps = gitSteps('o/r', sha, '/tmp/ws', { depth: 300 });
    expect(steps[1]?.slice(4, 6)).toEqual(['--depth', '300']);
    expect(baseFetchStep('/tmp/ws', 'https://github.com/o/r.git', 'b'.repeat(40))).toEqual([
      '-C',
      '/tmp/ws',
      'fetch',
      '--quiet',
      '--depth',
      '1',
      '--no-tags',
      '--no-recurse-submodules',
      'https://github.com/o/r.git',
      'b'.repeat(40),
    ]);
  });
});

describe('gitEnv', () => {
  it('passes the token as an extra header through GIT_CONFIG_* and disables hooks', () => {
    const env = gitEnv({ PATH: '/usr/bin' }, TOKEN);
    const pairs: Record<string, string | undefined> = {};
    for (let i = 0; i < Number(env.GIT_CONFIG_COUNT); i++) {
      pairs[env[`GIT_CONFIG_KEY_${i}`] ?? ''] = env[`GIT_CONFIG_VALUE_${i}`];
    }
    const header = pairs['http.https://github.com/.extraheader'];
    expect(header).toBe(
      `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`,
    );
    expect(pairs['core.hooksPath']).toBe('/dev/null');
    expect(pairs['core.symlinks']).toBe('false');
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(pairs['protocol.file.allow']).toBe('never');
  });

  it('without a token (local history reads) adds no auth header', () => {
    const env = gitEnv({}, undefined);
    const keys = Array.from(
      { length: Number(env.GIT_CONFIG_COUNT) },
      (_, i) => env[`GIT_CONFIG_KEY_${i}`],
    );
    expect(keys).not.toContain('http.https://github.com/.extraheader');
    expect(keys).toContain('core.hooksPath');
  });
});

describe('templateDir', () => {
  it('maps the template key to its lowercased folder', () => {
    expect(templateDir('/r', 'API')).toMatch(/templates[/\\]api$/);
    expect(templateDir('/r', 'FULLSTACK')).toMatch(/templates[/\\]fullstack$/);
  });
});
