import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunnerRequest } from '@hiremind/shared';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { encodeRunnerRequest, LocalProcessRunner, localRunnerEnv } from './test-runner.js';

const request: RunnerRequest = {
  runId: '0190e6b2-0000-7000-8000-000000000001',
  challengeId: '0190e6b2-0000-7000-8000-000000000002',
  purpose: 'VALIDATE_REFERENCE',
  template: 'API',
  workspace: { kind: 'bundle', url: 'http://localhost:9000/b?sig=1' },
  hiddenTestsUrl: 'http://localhost:9000/t?sig=1',
  callbackUrl: 'http://localhost:4000/internal/v1/runner/runs/x/result',
};
const secrets = { hiddenTestsKey: 'k'.repeat(43) + '=', sharedSecret: 's'.repeat(40) };

const dir = mkdtempSync(join(tmpdir(), 'hm-runner-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** CLI falso: guarda env y stdin junto a sí mismo y sale con el código indicado. */
function fakeCli(name: string, exitCode: number): string {
  const path = join(dir, `${name}.mjs`);
  const out = join(dir, `${name}.json`);
  writeFileSync(
    path,
    `import { writeFileSync } from 'node:fs';
let input = '';
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  writeFileSync(${JSON.stringify(out)}, JSON.stringify({ argv: process.argv.slice(2), env: process.env, input }));
  process.exit(${String(exitCode)});
});`,
  );
  return path;
}

function readOutput(name: string): { argv: string[]; env: Record<string, string>; input: string } {
  return JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as {
    argv: string[];
    env: Record<string, string>;
    input: string;
  };
}

describe('local runner environment', () => {
  it('passes only system variables, the two runner secrets and the insecure-http flag', () => {
    const env = localRunnerEnv(secrets, {
      PATH: '/usr/bin',
      HOME: '/home/x',
      DATABASE_URL: 'postgres://secret',
      ANTHROPIC_API_KEY: 'sk-secret',
      GITHUB_APP_PRIVATE_KEY: 'pem',
      JWT_SECRET: 'jwt',
    });
    expect(Object.keys(env).sort()).toEqual(
      [
        'HIDDEN_TESTS_KEY',
        'HOME',
        'NODE_ENV',
        'PATH',
        'RUNNER_ALLOW_INSECURE_HTTP',
        'RUNNER_SHARED_SECRET',
      ].sort(),
    );
    expect(env.RUNNER_ALLOW_INSECURE_HTTP).toBe('1');
    expect(localRunnerEnv({ ...secrets, githubToken: 'ghs_x' }, {}).GITHUB_TOKEN).toBe('ghs_x');
  });

  it('encodes the github workflow input as base64url JSON with the challenge id', () => {
    const decoded = JSON.parse(
      Buffer.from(encodeRunnerRequest(request), 'base64url').toString('utf8'),
    ) as RunnerRequest;
    expect(decoded).toEqual(request);
  });
});

describe('LocalProcessRunner', () => {
  it('spawns `node <cli> run` with the request on stdin and a minimal env', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://must-not-leak');
    const runner = new LocalProcessRunner(fakeCli('ok', 0), secrets);
    const failed = vi.fn(() => Promise.resolve());
    runner.onUndeliverable(failed);
    await runner.dispatch(request);
    await vi.waitFor(() => {
      expect(readOutput('ok').input).not.toBe('');
    });
    vi.unstubAllEnvs();
    const out = readOutput('ok');
    expect(out.argv).toEqual(['run']);
    expect(JSON.parse(out.input)).toEqual(request);
    expect(out.env.DATABASE_URL).toBeUndefined();
    expect(out.env.HIDDEN_TESTS_KEY).toBe(secrets.hiddenTestsKey);
    expect(out.env.RUNNER_ALLOW_INSECURE_HTTP).toBe('1');
    await new Promise((r) => setTimeout(r, 100));
    expect(failed).not.toHaveBeenCalled();
  });

  it('reports runs the CLI will never deliver (exit 2 and 3), but not internal errors (1)', async () => {
    for (const [name, code, reason] of [
      ['invalid', 2, 'runner_rejected'],
      ['undeliverable', 3, 'runner_undeliverable'],
    ] as const) {
      const runner = new LocalProcessRunner(fakeCli(name, code), secrets);
      const failed = vi.fn(() => Promise.resolve());
      runner.onUndeliverable(failed);
      await runner.dispatch(request);
      await vi.waitFor(() => {
        expect(failed).toHaveBeenCalledWith(request.runId, reason);
      });
    }
    const runner = new LocalProcessRunner(fakeCli('internal', 1), secrets);
    const failed = vi.fn(() => Promise.resolve());
    runner.onUndeliverable(failed);
    await runner.dispatch(request);
    await vi.waitFor(() => {
      expect(readOutput('internal').input).not.toBe('');
    });
    await new Promise((r) => setTimeout(r, 150));
    expect(failed).not.toHaveBeenCalled();
  });

  it('rejects a request that breaks the runner contract before spawning', async () => {
    const runner = new LocalProcessRunner(fakeCli('never', 0), secrets);
    const withoutChallenge: Partial<RunnerRequest> = { ...request };
    delete withoutChallenge.challengeId;
    await expect(runner.dispatch(withoutChallenge as RunnerRequest)).rejects.toThrow(
      'invalid_request',
    );
  });
});
