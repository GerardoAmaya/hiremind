import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  runnerResultSchema,
  type GeneratedFile,
  type HiremindConfig,
  type RunnerRequest,
  type RunnerResult,
} from '@hiremind/shared';
import { encodeBundle, encryptHiddenTests, verifyBodySignature } from '@hiremind/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SIGNATURE_HEADER } from './callback.js';
import { Docker } from './docker.js';
import { loadOrgRepoFixture, type OrgRepoFixture, type OrgRepoFixtureName } from './fixture.js';
import { writeFilesInside } from './fs-safe.js';
import type { SnapshotFetcher } from './org-run.js';
import { execArgs } from './process.js';
import { childEnv, parseEnv } from './request.js';
import { runAndReport } from './run.js';

/**
 * F4.6 de punta a punta con Docker real, un repo de empresa por runtime (examples/company-repos):
 * - VALIDATE_TEMPLATE: el snapshot tal cual -> todo test de HU falla (la API ya existente responde).
 * - VALIDATE_REFERENCE: snapshot + escrituras de la referencia -> todo pasa.
 * - GRADE (python y node): repo del candidato con la referencia y un hiremind.yml editado -> se usa
 *   la config de la petición, señales según el runtime.
 * - Fallos: install que falla, health que nunca responde.
 * El snapshot es un `git archive` del repo de ejemplo (mismo formato que el tarball de GitHub,
 * con el commit en la cabecera pax global); el repo del candidato se sirve por file://.
 */

const RUNNER_HOME = fileURLToPath(new URL('..', import.meta.url));
const dockerAvailable = await new Docker({
  bin: 'docker',
  env: childEnv(process.env),
}).isAvailable();

const env = parseEnv({
  HIDDEN_TESTS_KEY: randomBytes(32).toString('base64'),
  RUNNER_SHARED_SECRET: randomBytes(32).toString('hex'),
  RUNNER_ALLOW_INSECURE_HTTP: '1',
});

const GIT_ENV: NodeJS.ProcessEnv = {
  ...childEnv(process.env),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Acme',
  GIT_AUTHOR_EMAIL: 'dev@acme.example',
  GIT_COMMITTER_NAME: 'Acme',
  GIT_COMMITTER_EMAIL: 'dev@acme.example',
};

async function git(dir: string, args: string[]): Promise<string> {
  const res = await execArgs('git', ['-C', dir, ...args], {
    timeoutMs: 30_000,
    env: GIT_ENV,
    maxOutputBytes: 64 * 1024 * 1024,
  });
  if (res.code !== 0) throw new Error(`git ${args[0] ?? ''} failed: ${res.stderr}`);
  return res.stdout.trim();
}

interface Snapshot {
  dir: string;
  fullName: string;
  sha: string;
  tarball: Buffer;
}

describe.skipIf(!dockerAvailable)('runner org_repo with Docker (company repos)', () => {
  let server: Server;
  let base = '';
  let reposRoot = '';
  const blobs = new Map<string, Buffer>();
  const callbacks = new Map<string, { body: string; signature: string | undefined }>();

  beforeAll(async () => {
    reposRoot = await mkdtemp(path.join(tmpdir(), 'hm-org-repos-'));
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname.startsWith('/blob/')) {
        const blob = blobs.get(url.pathname.slice('/blob/'.length));
        res.writeHead(blob ? 200 : 404).end(blob);
        return;
      }
      if (req.method === 'POST' && url.pathname.startsWith('/callback/')) {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const sig = req.headers[SIGNATURE_HEADER];
          callbacks.set(url.pathname.slice('/callback/'.length), {
            body: Buffer.concat(chunks).toString('utf8'),
            signature: typeof sig === 'string' ? sig : undefined,
          });
          res.writeHead(202).end();
        });
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(reposRoot, { recursive: true, force: true });
  });

  /** Repo de la empresa en git (commit = snapshot) y su tarball como lo sirve GitHub. */
  async function snapshotOf(fixture: OrgRepoFixture): Promise<Snapshot> {
    const name = `repo-${randomBytes(4).toString('hex')}`;
    const dir = path.join(reposRoot, 'acme', name);
    await cp(fixture.repoDir, dir, {
      recursive: true,
      filter: (src) => !/(^|\/)(node_modules|target|__pycache__)$/.test(src),
    });
    await git(dir, ['init', '--quiet', '-b', 'main']);
    await git(dir, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
    await git(dir, ['add', '-A']);
    await git(dir, ['commit', '--quiet', '-m', 'feat: bookstore inventory']);
    const sha = await git(dir, ['rev-parse', 'HEAD']);
    // Mismo formato que GitHub: `git archive` con el directorio raíz owner-repo-sha7/.
    const out = path.join(reposRoot, `${name}.tar.gz`);
    await git(dir, [
      'archive',
      '--format=tar.gz',
      `--prefix=acme-${name}-${sha.slice(0, 7)}/`,
      '-o',
      out,
      sha,
    ]);
    return { dir, fullName: `acme/${name}`, sha, tarball: await readFile(out) };
  }

  async function run(
    fixture: OrgRepoFixture,
    snap: Snapshot,
    opts: {
      purpose: 'VALIDATE_REFERENCE' | 'VALIDATE_TEMPLATE' | 'GRADE';
      files?: readonly GeneratedFile[];
      config?: HiremindConfig;
      repo?: { fullName: string; sha: string; baseSha: string };
      healthTimeoutMs?: number;
    },
  ): Promise<RunnerResult> {
    const t0 = Date.now();
    const runId = randomUUID();
    const challengeId = randomUUID();
    const config = opts.config ?? fixture.config;
    blobs.set(`${runId}-bundle`, encodeBundle(opts.files ?? []));
    blobs.set(
      `${runId}-tests`,
      Buffer.from(
        encryptHiddenTests(fixture.challenge.hiddenTests, env.HIDDEN_TESTS_KEY, challengeId),
      ),
    );
    const request: RunnerRequest = {
      runId,
      challengeId,
      purpose: opts.purpose,
      template: 'API',
      workspace: opts.repo
        ? { kind: 'repo', fullName: opts.repo.fullName, sha: opts.repo.sha, installationId: 4242 }
        : { kind: 'bundle', url: `${base}/blob/${runId}-bundle?X-Amz-Signature=abc` },
      hiddenTestsUrl: `${base}/blob/${runId}-tests?X-Amz-Signature=def`,
      callbackUrl: `${base}/callback/${runId}`,
      orgRepo: {
        runtime: config.runtime,
        config,
        source: { installationId: 4242, repoFullName: snap.fullName, commitSha: snap.sha },
      },
    };
    if (opts.repo) request.baseSha = opts.repo.baseSha;
    const fetchSnapshot: SnapshotFetcher = (source) => {
      expect(source).toEqual({
        installationId: 4242,
        repoFullName: snap.fullName,
        commitSha: snap.sha,
      });
      return Promise.resolve(snap.tarball);
    };
    const { result, exitCode } = await runAndReport(request, env, process.env, {
      runnerHome: RUNNER_HOME,
      healthTimeoutMs: opts.healthTimeoutMs ?? 60_000,
      gitRemote: (fullName) => `file://${path.join(reposRoot, fullName)}`,
      org: {
        fetchSnapshot,
        mintToken: () => Promise.reject(new Error('no token in docker tests')),
      },
      progress: (line) => {
        console.warn(line);
      },
    });
    console.warn(
      `[docker-test] ${config.runtime} ${opts.purpose} ${result.outcome}${result.errorCode ? ` (${result.errorCode})` : ''} in ${String(Math.round((Date.now() - t0) / 1000))}s`,
    );
    expect(exitCode).toBe(0);
    const callback = callbacks.get(runId);
    expect(callback, 'callback received').toBeDefined();
    expect(
      verifyBodySignature(env.RUNNER_SHARED_SECRET, callback?.body ?? '', callback?.signature),
    ).toBe(true);
    const received = runnerResultSchema.parse(JSON.parse(callback?.body ?? '{}'));
    expect(received).toEqual(result);
    expect(result.logTail).not.toContain(env.HIDDEN_TESTS_KEY);
    expect(result.logTail).not.toContain('X-Amz-Signature');
    return result;
  }

  const cases: [OrgRepoFixtureName, string][] = [
    ['org-node-express', 'node22'],
    ['org-python-fastapi', 'python3.12'],
    ['org-java-javalin', 'java21'],
  ];

  for (const [name, runtime] of cases) {
    it(`${runtime}: snapshot fails every HU test, snapshot + reference passes everything`, async () => {
      const fixture = await loadOrgRepoFixture(RUNNER_HOME, name);
      expect(fixture.config.runtime).toBe(runtime);
      const snap = await snapshotOf(fixture);

      const template = await run(fixture, snap, { purpose: 'VALIDATE_TEMPLATE' });
      if (template.outcome !== 'completed') console.warn(template.logTail);
      expect(template.outcome).toBe('completed');
      const huTests = template.tests.filter((t) => t.storyKey !== null);
      expect(huTests.length).toBe(5);
      expect(huTests.filter((t) => t.status !== 'failed')).toEqual([]);
      // La API que ya existe responde: el test sin HU pasa en el snapshot.
      expect(
        template.tests.filter((t) => t.storyKey === null && t.status === 'passed'),
      ).toHaveLength(1);
      expect(template.logTail).toContain('hiremind.yml: matches the validated config');

      const reference = await run(fixture, snap, {
        purpose: 'VALIDATE_REFERENCE',
        files: fixture.challenge.referenceSolution,
      });
      if (reference.outcome !== 'completed') console.warn(reference.logTail);
      expect(reference.outcome).toBe('completed');
      expect(reference.tests.length).toBe(6);
      expect(reference.tests.filter((t) => t.status !== 'passed')).toEqual([]);
      expect(new Set(reference.tests.map((t) => t.storyKey))).toEqual(
        new Set([null, 'HU-1', 'HU-2', 'HU-3']),
      );
      expect(reference.logTail).toContain('6/6 hidden tests passed');
      expect(reference.staticSignals).toBeUndefined();
    });
  }

  /** Repo del candidato: el snapshot (baseSha) + un commit con la referencia y otro hiremind.yml. */
  async function candidateRepo(
    fixture: OrgRepoFixture,
    snap: Snapshot,
  ): Promise<{ fullName: string; sha: string; baseSha: string }> {
    await writeFilesInside(snap.dir, [
      ...fixture.challenge.referenceSolution,
      // El candidato intenta cambiar cómo se arranca su app: el runner debe ignorarlo.
      {
        path: 'hiremind.yml',
        content: `version: 1\nruntime: ${fixture.config.runtime}\ninstall: echo pwned\nstart: sleep 1000\nport: 4000\nhealth: /health\n`,
      },
    ]);
    await git(snap.dir, ['add', '-A']);
    await git(snap.dir, ['commit', '--quiet', '-m', 'feat: restock endpoint']);
    return {
      fullName: snap.fullName,
      sha: await git(snap.dir, ['rev-parse', 'HEAD']),
      baseSha: snap.sha,
    };
  }

  it('python3.12 GRADE: payload config wins over an edited hiremind.yml; Node signals are skipped', async () => {
    const fixture = await loadOrgRepoFixture(RUNNER_HOME, 'org-python-fastapi');
    const snap = await snapshotOf(fixture);
    const repo = await candidateRepo(fixture, snap);
    const result = await run(fixture, snap, { purpose: 'GRADE', repo });
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(result.outcome).toBe('completed');
    expect(result.tests.filter((t) => t.status !== 'passed')).toEqual([]);
    expect(result.logTail).toContain(
      'hiremind.yml: differs from the validated config (install, start, port)',
    );
    const s = result.staticSignals;
    expect(s?.typescript?.status).toBe('skipped');
    expect(s?.eslint?.status).toBe('skipped');
    expect(s?.candidateTests?.status).toBe('skipped');
    expect(s?.npmAudit?.status).toBe('skipped');
    expect(s?.secrets?.status).toBe('ok');
    expect(s?.commits?.status).toBe('ok');
    expect(s?.commits?.total).toBe(1);
  });

  it('node22 GRADE: npm audit and ESLint run, tsc is skipped (no tsconfig)', async () => {
    const fixture = await loadOrgRepoFixture(RUNNER_HOME, 'org-node-express');
    const snap = await snapshotOf(fixture);
    const repo = await candidateRepo(fixture, snap);
    const result = await run(fixture, snap, { purpose: 'GRADE', repo });
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(result.outcome).toBe('completed');
    expect(result.tests.filter((t) => t.status !== 'passed')).toEqual([]);
    const s = result.staticSignals;
    expect(s?.npmAudit?.status).toBe('ok');
    expect(s?.typescript?.status).toBe('skipped');
    expect(['ok', 'error']).toContain(s?.eslint?.status);
    expect(s?.candidateTests?.status).toBe('skipped');
    expect(s?.commits?.total).toBe(1);
  });

  it('node22: a failing install reports install_failed; a health path that never answers reports start_failed', async () => {
    const fixture = await loadOrgRepoFixture(RUNNER_HOME, 'org-node-express');
    const snap = await snapshotOf(fixture);
    const failing = await run(fixture, snap, {
      purpose: 'VALIDATE_TEMPLATE',
      config: { ...fixture.config, install: 'echo installing; exit 3' },
    });
    expect(failing.outcome).toBe('error');
    expect(failing.errorCode).toBe('install_failed');
    expect(failing.logTail).toContain('install exited 3');
    // El comando distinto al del repo queda como evidencia (solo nombres de campos).
    expect(failing.logTail).toContain('differs from the validated config (install)');

    const unhealthy = await run(fixture, snap, {
      purpose: 'VALIDATE_TEMPLATE',
      config: { ...fixture.config, health: '/does-not-exist' },
      healthTimeoutMs: 8_000,
    });
    expect(unhealthy.outcome).toBe('error');
    expect(unhealthy.errorCode).toBe('start_failed');
    expect(unhealthy.logTail).toContain('GET /does-not-exist on port 3000 did not answer 2xx');
    expect(unhealthy.logTail).toContain('bookstore inventory listening on :3000');
  });
});
