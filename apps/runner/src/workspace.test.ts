import { describe, expect, it } from 'vitest';
import { gitEnv, gitSteps, templateDir } from './workspace.js';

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
    expect(steps.flat().join(' ')).not.toContain(TOKEN);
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
  });
});

describe('templateDir', () => {
  it('maps the template key to its lowercased folder', () => {
    expect(templateDir('/r', 'API')).toMatch(/templates[/\\]api$/);
    expect(templateDir('/r', 'FULLSTACK')).toMatch(/templates[/\\]fullstack$/);
  });
});
