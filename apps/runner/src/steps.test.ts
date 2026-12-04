import { describe, expect, it } from 'vitest';
import {
  APP_NETWORK_ALIAS,
  appArgs,
  CHALLENGE_BASE_URL,
  NPM_CI,
  testsArgs,
  workspaceStepArgs,
} from './steps.js';
import { API_STRATEGY, FULLSTACK_STRATEGY, QA_STRATEGY, strategyFor } from './strategy.js';

const ctx = {
  workspace: '/tmp/hm-run-x/workspace',
  appImage: 'hiremind-runner-app:abc',
  hostUser: '501:20',
};

/** Valor que sigue a un flag (`--network bridge` -> `bridge`). */
function flag(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

function expectSandboxed(args: readonly string[]): void {
  expect(args).toContain('--read-only');
  expect(flag(args, '--cap-drop')).toBe('ALL');
  expect(flag(args, '--security-opt')).toBe('no-new-privileges');
  expect(flag(args, '--memory')).toBe('1g');
  expect(args).not.toContain('--privileged');
  // Un solo valor por flag: Docker se queda con el último y un duplicado escondería un límite.
  expect(args.filter((a) => a === '--pids-limit')).toHaveLength(1);
}

describe('strategyFor', () => {
  it('returns the strategy of each template', () => {
    expect(strategyFor('API')).toBe(API_STRATEGY);
    expect(strategyFor('FULLSTACK')).toBe(FULLSTACK_STRATEGY);
    expect(strategyFor('QA')).toBe(QA_STRATEGY);
    // PRODUCT es un entregable: nunca llega al runner.
    expect(strategyFor('PRODUCT')).toBeNull();
    for (const t of ['ACCOUNTING', 'AUDIT', 'HR'] as const) expect(strategyFor(t)).toBeNull();
    // QA usa la imagen y el reporte de vitest de API, solo VALIDATE_QA y con variantes.
    expect(QA_STRATEGY.tests.imageRepository).toBe(API_STRATEGY.tests.imageRepository);
    expect(QA_STRATEGY.purposes).toEqual(['VALIDATE_QA', 'GRADE']);
    expect(QA_STRATEGY.grade).toBe('candidate-tests');
    expect(API_STRATEGY.grade).toBe('static-signals');
    expect(QA_STRATEGY.variants).not.toBeNull();
    expect(API_STRATEGY.variants).toBeNull();
    expect(API_STRATEGY.purposes).not.toContain('VALIDATE_QA');
    expect(API_STRATEGY.build).toBeNull();
    expect(FULLSTACK_STRATEGY.build).toEqual(['npm', 'run', 'build']);
  });
});

describe('docker step arguments', () => {
  it('installs with network and without lifecycle scripts', () => {
    const args = workspaceStepArgs(ctx, 'hm-x-install', 'bridge', NPM_CI);
    expectSandboxed(args);
    expect(flag(args, '--network')).toBe('bridge');
    expect(flag(args, '--user')).toBe('501:20');
    expect(args.slice(-NPM_CI.length)).toEqual(NPM_CI);
    expect(NPM_CI).toContain('--ignore-scripts');
  });

  it('builds without network', () => {
    const args = workspaceStepArgs(ctx, 'hm-x-build', 'none', ['npm', 'run', 'build']);
    expectSandboxed(args);
    expect(flag(args, '--network')).toBe('none');
  });

  it('QA variants mount the shared node_modules read-only over the read-only copy', () => {
    const args = appArgs(
      {
        ...ctx,
        workspace: '/tmp/hm-run-x/variants/0',
        nodeModules: '/tmp/hm-run-x/workspace/node_modules',
      },
      'hm-x-v0-app',
      'hm-x-net',
    );
    expectSandboxed(args);
    const mounts = args.filter((_a, i) => args[i - 1] === '-v');
    expect(mounts).toEqual([
      '/tmp/hm-run-x/variants/0:/app:ro',
      '/tmp/hm-run-x/workspace/node_modules:/app/node_modules:ro',
    ]);
    expect(flag(args, '--network-alias')).toBe('challenge-app');
    // Sin nodeModules, un solo montaje (API, FULLSTACK y la referencia de QA).
    expect(appArgs(ctx, 'a', 'n').filter((a) => a === '-v')).toHaveLength(1);
  });

  it('starts the app read-only on the internal network as challenge-app', () => {
    const args = appArgs(ctx, 'hm-x-app', 'hm-x-net');
    expectSandboxed(args);
    expect(flag(args, '--network')).toBe('hm-x-net');
    expect(flag(args, '--network-alias')).toBe('challenge-app');
    expect(APP_NETWORK_ALIAS).not.toBe('app');
    expect(flag(args, '-v')).toBe(`${ctx.workspace}:/app:ro`);
    expect(args.slice(-2)).toEqual(['npm', 'start']);
  });

  it.each([
    ['API', API_STRATEGY, '1000:1000', '/out', '256'],
    ['FULLSTACK', FULLSTACK_STRATEGY, '1001:1001', '/results', '512'],
  ] as const)(
    'runs %s hidden tests read-only against challenge-app',
    (_key, strategy, user, out, pids) => {
      const args = testsArgs(strategy, {
        name: 'hm-x-tests',
        network: 'hm-x-net',
        image: 'img:tag',
        hiddenDir: '/tmp/h',
        outDir: '/tmp/o',
      });
      expectSandboxed(args);
      expect(flag(args, '--network')).toBe('hm-x-net');
      expect(flag(args, '--user')).toBe(user);
      expect(flag(args, '--pids-limit')).toBe(pids);
      expect(args).toContain('/tmp/h:/runner/tests:ro');
      expect(args).toContain(`/tmp/o:${out}`);
      expect(args).toContain(`CHALLENGE_BASE_URL=${CHALLENGE_BASE_URL}`);
      expect(CHALLENGE_BASE_URL).toBe('http://challenge-app:3000');
      expect(args.at(-1)).toBe('img:tag');
    },
  );

  it('gives Chromium a larger /dev/shm only for FULLSTACK', () => {
    const opts = { name: 'n', network: 'net', image: 'i', hiddenDir: '/h', outDir: '/o' };
    expect(flag(testsArgs(FULLSTACK_STRATEGY, opts), '--shm-size')).toBe('256m');
    expect(testsArgs(API_STRATEGY, opts)).not.toContain('--shm-size');
  });
});
