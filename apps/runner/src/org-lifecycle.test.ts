import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { HiremindConfig } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orgInstall, orgStartAndTest, type OrgLifecycleContext } from './org-lifecycle.js';
import {
  containerWorkdir,
  healthProbeArgs,
  orgAppArgs,
  orgInstallArgs,
  orgPermissionsArgs,
  RUNTIME_IMAGES,
  type OrgStepContext,
} from './org-steps.js';
import type { ExecResult } from './process.js';
import { LogSink, RunFailure } from './run-common.js';
import { ORG_REPO_STRATEGY } from './strategy.js';

const config: HiremindConfig = {
  version: 1,
  runtime: 'java21',
  install: 'mvn -B -q package; echo "$HOME" && rm -rf / # nunca en el host',
  start: 'java -jar target/app.jar',
  port: 8080,
  health: '/health?deep=1',
  workdir: 'services/api',
};

const steps: OrgStepContext = {
  workspace: '/tmp/hm-org-x/workspace',
  home: '/tmp/hm-org-x/home',
  image: 'hiremind-runner-java:abc',
  hostUser: '1001:118',
  workdir: 'services/api',
};

function flag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

function expectSandboxed(args: readonly string[]): void {
  expect(args).toContain('--read-only');
  expect(flag(args, '--cap-drop')).toBe('ALL');
  expect(flag(args, '--security-opt')).toBe('no-new-privileges');
  expect(flag(args, '--memory')).toBe('1g');
  expect(flag(args, '--cpus')).toBe('1');
  expect(args).not.toContain('--privileged');
  expect(args.filter((a) => a === '--pids-limit')).toHaveLength(1);
}

describe('org step arguments', () => {
  it('install: network on, workspace and HOME writable, command as ONE argv element after sh -c', () => {
    const args = orgInstallArgs(steps, 'hm-x-install', config.install);
    expectSandboxed(args);
    expect(flag(args, '--network')).toBe('bridge');
    expect(flag(args, '--user')).toBe('1001:118');
    expect(args).toContain('/tmp/hm-org-x/workspace:/app');
    expect(args).toContain('/tmp/hm-org-x/home:/home/hiremind');
    expect(flag(args, '-w')).toBe('/app/services/api');
    expect(args.slice(-4)).toEqual([steps.image, 'sh', '-c', config.install]);
    expect(args.filter((a) => a.includes('rm -rf'))).toHaveLength(1);
  });

  it('app: internal network, read-only mounts, fixed unprivileged user, PORT from the config', () => {
    const args = orgAppArgs(steps, 'hm-x-app', 'hm-x-net', config);
    expectSandboxed(args);
    expect(flag(args, '--network')).toBe('hm-x-net');
    expect(flag(args, '--network-alias')).toBe('challenge-app');
    expect(flag(args, '--user')).toBe('1000:1000');
    expect(args).toContain('/tmp/hm-org-x/workspace:/app:ro');
    expect(args).toContain('/tmp/hm-org-x/home:/home/hiremind:ro');
    expect(args).toContain('PORT=8080');
    expect(args).not.toContain('bridge');
    expect(args.slice(-3)).toEqual(['sh', '-c', config.start]);
  });

  it('permissions and health probe never get internet', () => {
    const perms = orgPermissionsArgs(steps, 'hm-x-perms');
    expect(flag(perms, '--network')).toBe('none');
    expect(perms.slice(-4)).toEqual(['-R', 'a+rX', '/app', '/home/hiremind']);
    const probe = healthProbeArgs({
      name: 'hm-x-health',
      network: 'hm-x-net',
      image: 'tests:1',
      url: 'http://challenge-app:8080/health?deep=1',
      timeoutMs: 60_000,
    });
    expectSandboxed(probe);
    expect(flag(probe, '--network')).toBe('hm-x-net');
    expect(probe.slice(-2)).toEqual(['http://challenge-app:8080/health?deep=1', '60000']);
  });

  it('maps every runtime to its image and the workdir to the container path', () => {
    expect(RUNTIME_IMAGES.node22.contextDir).toBe('app');
    expect(RUNTIME_IMAGES['python3.12'].contextDir).toBe('python');
    expect(RUNTIME_IMAGES.java21.contextDir).toBe('java');
    expect(containerWorkdir('')).toBe('/app');
    expect(containerWorkdir('a/b')).toBe('/app/a/b');
  });
});

// ---------------------------------------------------------------------------------------------
// Ciclo de vida con un Docker falso
// ---------------------------------------------------------------------------------------------

type Step = 'install' | 'perms' | 'network' | 'app' | 'health' | 'tests' | 'logs';

function classify(args: readonly string[]): Step {
  if (args[0] === 'network') return 'network';
  if (args[0] === 'logs') return 'logs';
  const name = flag(args, '--name') ?? '';
  return name.split('-').at(-1) as Step;
}

const ok: ExecResult = { code: 0, stdout: '', stderr: '', timedOut: false, aborted: false };

const REPORT = JSON.stringify({
  testResults: [
    {
      name: '/runner/tests/restock.test.ts',
      status: 'passed',
      assertionResults: [
        {
          title: '[HU-1][AC-1] restocks',
          ancestorTitles: ['HU-1'],
          status: 'passed',
          duration: 12,
          failureMessages: [],
        },
      ],
    },
  ],
});

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'hm-life-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function harness(overrides: Partial<Record<Step, Partial<ExecResult>>>, writeReport = true) {
  const calls: { step: Step; args: readonly string[]; timeoutMs: number }[] = [];
  const outDir = path.join(tmp, `out-${String(Math.random()).slice(2)}`);
  const log = new LogSink();
  const ctx: OrgLifecycleContext = {
    docker: {
      exec: async (args, timeoutMs) => {
        const step = classify(args);
        calls.push({ step, args, timeoutMs });
        if (step === 'tests' && writeReport)
          await writeFile(path.join(outDir, 'results.json'), REPORT);
        if (step === 'logs') return { ...ok, stdout: 'Exception in thread "main" boom' };
        return { ...ok, ...overrides[step] };
      },
    },
    steps,
    config,
    strategy: ORG_REPO_STRATEGY,
    testsImage: 'tests:1',
    testsDir: path.join(tmp, 'hidden'),
    outDir,
    network: 'hm-x-net',
    names: {
      install: 'hm-x-install',
      perms: 'hm-x-perms',
      app: 'hm-x-app',
      health: 'hm-x-health',
      tests: 'hm-x-tests',
    },
    log,
    checkAborted: () => undefined,
    parseReport: (raw) => ORG_REPO_STRATEGY.parseReport(raw, (t) => t),
  };
  return { ctx, calls, log };
}

const timeouts = { startMs: 60_000, testsMs: 240_000 };

describe('orgInstall / orgStartAndTest with a fake Docker', () => {
  it('runs install -> perms -> network -> app -> health -> tests and returns the parsed tests', async () => {
    const { ctx, calls, log } = harness({});
    let networkCreated = false;
    await orgInstall(ctx, 300_000);
    const tests = await orgStartAndTest(ctx, timeouts, {
      onNetworkCreated: () => {
        networkCreated = true;
      },
    });
    expect(calls.map((c) => c.step)).toEqual([
      'install',
      'perms',
      'network',
      'app',
      'health',
      'tests',
      'logs',
    ]);
    expect(networkCreated).toBe(true);
    expect(calls[0]?.timeoutMs).toBe(300_000);
    expect(calls[2]?.args).toEqual(['network', 'create', '--internal', 'hm-x-net']);
    // El sondeo recibe la URL de health con el puerto de la config y su propio tope.
    expect(calls[4]?.args).toContain('http://challenge-app:8080/health?deep=1');
    expect(calls[4]?.args).toContain('60000');
    expect(calls[5]?.args).toContain('CHALLENGE_BASE_URL=http://challenge-app:8080');
    expect(calls[5]?.timeoutMs).toBe(240_000);
    expect(tests).toEqual([
      expect.objectContaining({ storyKey: 'HU-1', criterionKey: 'AC-1', status: 'passed' }),
    ]);
    expect(log.toString()).toContain('GET /health?deep=1 -> 2xx');
  });

  it('install that exits non-zero or times out -> install_failed, nothing starts', async () => {
    const failing = harness({ install: { code: 1, stderr: 'npm ERR! 404' } });
    const err = await orgInstall(failing.ctx, 300_000).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RunFailure);
    expect(err).toMatchObject({ code: 'install_failed', message: 'install exited 1' });
    expect(failing.calls.map((c) => c.step)).toEqual(['install']);
    expect(failing.log.toString()).toContain('npm ERR! 404');

    const slow = harness({ install: { code: null, timedOut: true } });
    await expect(orgInstall(slow.ctx, 300_000)).rejects.toMatchObject({
      code: 'install_failed',
      message: 'install timed out after 300s',
    });
  });

  it('health never ready -> start_failed with the app logs, tests never run', async () => {
    const { ctx, calls, log } = harness({ health: { code: 1 } });
    await expect(
      orgStartAndTest(ctx, timeouts, { onNetworkCreated: () => undefined }),
    ).rejects.toMatchObject({
      code: 'start_failed',
      message: 'GET /health?deep=1 on port 8080 did not answer 2xx within 60s',
    });
    expect(calls.map((c) => c.step)).toEqual(['network', 'app', 'health', 'logs']);
    // Margen sobre el tope del sondeo para que nunca lo corte Docker antes que el propio script.
    expect(calls[2]?.timeoutMs).toBe(90_000);
    expect(log.toString()).toContain('boom');
  });

  it('app container that cannot start -> start_failed; tests timeout -> timeout; no report -> tests_unreadable', async () => {
    const app = harness({ app: { code: 125, stderr: 'no such image' } });
    await expect(
      orgStartAndTest(app.ctx, timeouts, { onNetworkCreated: () => undefined }),
    ).rejects.toMatchObject({
      code: 'start_failed',
    });
    const slow = harness({ tests: { code: null, timedOut: true } });
    await expect(
      orgStartAndTest(slow.ctx, timeouts, { onNetworkCreated: () => undefined }),
    ).rejects.toMatchObject({
      code: 'timeout',
    });
    const silent = harness({}, false);
    await expect(
      orgStartAndTest(silent.ctx, timeouts, { onNetworkCreated: () => undefined }),
    ).rejects.toMatchObject({
      code: 'tests_unreadable',
    });
  });

  it('a failing network create is an internal error and marks nothing', async () => {
    const { ctx } = harness({ network: { code: 1, stderr: 'daemon down' } });
    let created = false;
    await expect(
      orgStartAndTest(ctx, timeouts, {
        onNetworkCreated: () => {
          created = true;
        },
      }),
    ).rejects.toThrow(/network_create_failed/);
    expect(created).toBe(false);
  });
});
