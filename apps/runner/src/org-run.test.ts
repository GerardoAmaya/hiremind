import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { RunnerRequest } from '@hiremind/shared';
import { encodeBundle } from '@hiremind/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORG_REPO_FIXTURES, loadOrgRepoFixture } from './fixture.js';
import { appCredentials } from './org-run.js';
import { parseEnv } from './request.js';
import { executeRun } from './run.js';
import { entry, pax, tarGz } from './testing/tar.js';

/**
 * executeRun con `orgRepo`, sin Docker: todo lo que debe fallar ANTES de instalar nada (plan,
 * rutas del paquete, credenciales de la App). RUNNER_DOCKER_BIN apunta a un binario inexistente:
 * si algo intentara usar Docker más allá de la limpieza, la corrida no podría completar.
 */

const RUNNER_HOME = fileURLToPath(new URL('..', import.meta.url));
const env = parseEnv({
  HIDDEN_TESTS_KEY: randomBytes(32).toString('base64'),
  RUNNER_SHARED_SECRET: randomBytes(32).toString('hex'),
  RUNNER_DOCKER_BIN: '/nonexistent/docker',
});

let server: Server;
let base = '';
const blobs = new Map<string, Buffer>();

beforeAll(async () => {
  server = createServer((req, res) => {
    const blob = blobs.get(req.url ?? '');
    res.writeHead(blob ? 200 : 404).end(blob);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const SHA = 'f'.repeat(40);
const config = {
  version: 1 as const,
  runtime: 'node22' as const,
  install: 'npm ci',
  start: 'npm start',
  port: 3000,
  health: '/health',
};

function request(over: Partial<RunnerRequest> = {}): RunnerRequest {
  return {
    runId: '0b9f0a52-3a0e-4d8e-9a43-6a2b1f3c9d10',
    challengeId: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
    purpose: 'VALIDATE_REFERENCE',
    template: 'API',
    workspace: { kind: 'bundle', url: `${base}/bundle` },
    hiddenTestsUrl: `${base}/tests`,
    callbackUrl: `${base}/callback`,
    orgRepo: {
      runtime: 'node22',
      config,
      source: { installationId: 31337, repoFullName: 'acme/bookstore', commitSha: SHA },
    },
    ...over,
  };
}

describe('executeRun with orgRepo (no Docker needed)', () => {
  it('an inconsistent plan is an internal error before any download', async () => {
    let fetched = false;
    const result = await executeRun(request({ template: 'FULLSTACK' }), env, process.env, {
      runnerHome: RUNNER_HOME,
      org: {
        fetchSnapshot: () => {
          fetched = true;
          return Promise.resolve(Buffer.alloc(0));
        },
      },
    });
    expect(result).toMatchObject({ outcome: 'error', errorCode: 'internal', tests: [] });
    expect(result.logTail).toContain('org_repo_template: FULLSTACK');
    expect(fetched).toBe(false);
  });

  it('a bundle that writes outside the allowed paths is rejected before fetching the snapshot', async () => {
    for (const p of ['.github/workflows/x.yml', 'hiremind.yml', '.git/hooks/pre-commit']) {
      blobs.set('/bundle', encodeBundle([{ path: p, content: 'x' }]));
      let fetched = false;
      const result = await executeRun(request(), env, process.env, {
        runnerHome: RUNNER_HOME,
        org: {
          fetchSnapshot: () => {
            fetched = true;
            return Promise.resolve(Buffer.alloc(0));
          },
        },
      });
      expect(result.errorCode, p).toBe('internal');
      expect(result.logTail).toContain('workspace: unsafe path');
      expect(fetched).toBe(false);
    }
  });

  it('GRADE on a company-org repo without App credentials fails cleanly, no token is invented', async () => {
    const result = await executeRun(
      request({
        purpose: 'GRADE',
        workspace: { kind: 'repo', fullName: 'acme/cand-1', sha: SHA, installationId: 31337 },
      }),
      env,
      process.env,
      { runnerHome: RUNNER_HOME },
    );
    expect(result).toMatchObject({ outcome: 'error', errorCode: 'internal' });
    expect(result.logTail).toContain('workspace: github_app: credentials_missing');
    // Las señales que ya se sabían (ninguna aún) no se inventan.
    expect(result.staticSignals).toBeUndefined();
  });

  it('a snapshot that is not a tarball is reported without echoing its content', async () => {
    blobs.set('/bundle', encodeBundle([]));
    const result = await executeRun(request(), env, process.env, {
      runnerHome: RUNNER_HOME,
      org: { fetchSnapshot: () => Promise.resolve(Buffer.from('SECRET-ish garbage')) },
    });
    expect(result.errorCode).toBe('internal');
    expect(result.logTail).toContain('workspace: archive_invalid: gzip');
    expect(result.logTail).not.toContain('garbage');
  });

  it('company tests (level 2): restored from the pinned tarball, never from the encrypted blob', async () => {
    blobs.set('/bundle', encodeBundle([]));
    const ownConfig = {
      ...config,
      stories: 'stories.md',
      hidden_tests: 'hiremind-tests',
      test: 'npm test',
    };
    const ownRequest = request({
      purpose: 'VALIDATE_TEMPLATE',
      hiddenTestsUrl: `${base}/never-downloaded`,
      orgRepo: {
        runtime: 'node22',
        config: ownConfig,
        source: { installationId: 31337, repoFullName: 'acme/bookstore', commitSha: SHA },
      },
    });
    const tarball = (withTests: boolean): Buffer =>
      tarGz(
        pax({ comment: SHA }, 'g'),
        entry('acme-bookstore-fffffff/package.json', '{}'),
        ...(withTests
          ? [entry('acme-bookstore-fffffff/hiremind-tests/a.test.mjs', 'test("HU-1 AC-1 x")')]
          : []),
      );
    const missing = await executeRun(ownRequest, env, process.env, {
      runnerHome: RUNNER_HOME,
      org: { fetchSnapshot: () => Promise.resolve(tarball(false)) },
    });
    expect(missing.errorCode).toBe('internal');
    expect(missing.logTail).toContain('"hiremind-tests" has no files at the pinned commit');

    // Con la carpeta, la corrida pasa la restauración (y luego falla sin Docker en las imágenes).
    const restored = await executeRun(ownRequest, env, process.env, {
      runnerHome: RUNNER_HOME,
      org: { fetchSnapshot: () => Promise.resolve(tarball(true)) },
    });
    expect(restored.logTail).toContain('hidden tests: 1 file(s) from "hiremind-tests"');
    expect(restored.logTail).not.toContain('never-downloaded');
  });

  it('App credentials come only from the environment', () => {
    expect(appCredentials(env)).toBeNull();
    expect(
      appCredentials({ ...env, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k'.repeat(80) }),
    ).toEqual({ appId: '1', privateKey: 'k'.repeat(80) });
  });
});

describe('org repo fixtures', () => {
  it('each fixture parses, its reference writes are allowed and its example repo has a valid hiremind.yml', async () => {
    const runtimes = [];
    for (const name of ORG_REPO_FIXTURES) {
      const f = await loadOrgRepoFixture(RUNNER_HOME, name);
      runtimes.push(f.config.runtime);
      expect(f.challenge.hiddenTests.map((t) => t.path)).toEqual(['restock.test.ts']);
      expect(f.challenge.referenceSolution.length).toBeGreaterThan(0);
    }
    expect(runtimes).toEqual(['node22', 'python3.12', 'java21']);
  });
});
