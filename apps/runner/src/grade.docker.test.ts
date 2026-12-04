import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  runnerResultSchema,
  type GeneratedChallenge,
  type GeneratedFile,
  type GeneratedQaChallenge,
  type RunnerRequest,
  type RunnerResult,
} from '@hiremind/shared';
import { encodeBundle, encryptHiddenTests, verifyBodySignature } from '@hiremind/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SIGNATURE_HEADER } from './callback.js';
import { Docker } from './docker.js';
import {
  loadSampleChallenge,
  loadSampleFullstackChallenge,
  loadSampleQaChallenge,
} from './fixture.js';
import { copyTemplate, writeFilesInside } from './fs-safe.js';
import { execArgs } from './process.js';
import { childEnv, parseEnv } from './request.js';
import { runAndReport } from './run.js';

/**
 * GRADE de punta a punta con Docker real (F5). El repo del candidato es un repo git local servido
 * por file:// (opción `gitRemote`, solo para tests), con el commit de la plantilla (baseSha) y los
 * commits del candidato encima, como lo deja la GitHub App.
 * - API: la referencia de sample-api como candidato -> tests ocultos pasan y hay señales.
 * - API con un secreto plantado y un error de TS -> detectados y el valor nunca sale.
 * - QA: tests de demo-solutions/qa-coupons -> 5 fallas detectadas y 0 falsos positivos.
 * - QA con un test que falla también en la referencia -> 1 falso positivo.
 */

const RUNNER_HOME = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = path.resolve(RUNNER_HOME, '..', '..');
const dockerAvailable = await new Docker({
  bin: 'docker',
  env: childEnv(process.env),
}).isAvailable();

const env = parseEnv({
  HIDDEN_TESTS_KEY: randomBytes(32).toString('base64'),
  RUNNER_SHARED_SECRET: randomBytes(32).toString('hex'),
  RUNNER_ALLOW_INSECURE_HTTP: '1',
});

// Valor falso armado en tiempo de ejecución (el escáner de GitHub no lo confunde con uno real).
const PLANTED = ['sk', '_live_', 'Q9vX2mT7rB4kL8pZ3wN6'].join('');
const AWS_ID = ['AKIA', 'Z3K8M2Q7B9X4N6P1'].join('');

const GIT_ENV: NodeJS.ProcessEnv = {
  ...childEnv(process.env),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Candidate',
  GIT_AUTHOR_EMAIL: 'candidate@example.com',
  GIT_COMMITTER_NAME: 'Candidate',
  GIT_COMMITTER_EMAIL: 'candidate@example.com',
};

async function git(dir: string, args: string[]): Promise<string> {
  const res = await execArgs('git', ['-C', dir, ...args], { timeoutMs: 30_000, env: GIT_ENV });
  if (res.code !== 0) throw new Error(`git ${args[0] ?? ''} failed: ${res.stderr}`);
  return res.stdout.trim();
}

interface Repo {
  fullName: string;
  baseSha: string;
  sha: string;
}

describe.skipIf(!dockerAvailable)('runner GRADE with Docker', () => {
  let server: Server;
  let base = '';
  let reposRoot = '';
  let challenge: GeneratedChallenge;
  let fullstack: GeneratedChallenge;
  let qa: GeneratedQaChallenge;
  const blobs = new Map<string, Buffer>();
  const callbacks = new Map<string, { body: string; signature: string | undefined }>();

  beforeAll(async () => {
    challenge = await loadSampleChallenge(RUNNER_HOME);
    fullstack = await loadSampleFullstackChallenge(RUNNER_HOME);
    qa = await loadSampleQaChallenge(RUNNER_HOME);
    reposRoot = await mkdtemp(path.join(tmpdir(), 'hm-repos-'));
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

  /** Repo del candidato: plantilla + CHALLENGE.md (baseSha) y luego sus commits. */
  async function makeRepo(
    template: 'api' | 'fullstack' | 'qa',
    commits: { message: string; files: readonly GeneratedFile[] }[],
  ): Promise<Repo> {
    const name = `c-${randomBytes(4).toString('hex')}`;
    const dir = path.join(reposRoot, 'org', name);
    await copyTemplate(path.join(RUNNER_HOME, 'templates', template), dir);
    await writeFile(path.join(dir, 'CHALLENGE.md'), '# Challenge\n');
    await git(dir, ['init', '--quiet', '-b', 'main']);
    // El runner pide SHAs concretos (como a GitHub).
    await git(dir, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
    await git(dir, ['add', '-A']);
    await git(dir, ['commit', '--quiet', '-m', 'chore: challenge']);
    const baseSha = await git(dir, ['rev-parse', 'HEAD']);
    for (const c of commits) {
      await writeFilesInside(dir, c.files);
      await git(dir, ['add', '-A']);
      await git(dir, ['commit', '--quiet', '-m', c.message]);
    }
    return { fullName: `org/${name}`, baseSha, sha: await git(dir, ['rev-parse', 'HEAD']) };
  }

  async function grade(
    template: 'API' | 'FULLSTACK' | 'QA',
    repo: Repo,
  ): Promise<{ result: RunnerResult; body: string }> {
    const hiddenTests = template === 'FULLSTACK' ? fullstack.hiddenTests : challenge.hiddenTests;
    const t0 = Date.now();
    const runId = randomUUID();
    const challengeId = randomUUID();
    blobs.set(
      `${runId}-tests`,
      Buffer.from(encryptHiddenTests(hiddenTests, env.HIDDEN_TESTS_KEY, challengeId)),
    );
    const request: RunnerRequest = {
      runId,
      challengeId,
      purpose: 'GRADE',
      template,
      workspace: { kind: 'repo', fullName: repo.fullName, sha: repo.sha },
      baseSha: repo.baseSha,
      hiddenTestsUrl: `${base}/blob/${runId}-tests?X-Amz-Signature=def`,
      callbackUrl: `${base}/callback/${runId}`,
    };
    if (template === 'QA') {
      blobs.set(`${runId}-ref`, encodeBundle(qa.referenceApp));
      request.referenceAppUrl = `${base}/blob/${runId}-ref?X-Amz-Signature=ghi`;
      // Una variante por falla, sin ALL_BUGS (contrato de GRADE de QA).
      request.variants = qa.bugs.map((b) => ({ key: b.key, replacements: b.replacements }));
    }
    const { result, exitCode } = await runAndReport(request, env, process.env, {
      runnerHome: RUNNER_HOME,
      healthTimeoutMs: 30_000,
      gitRemote: (fullName) => `file://${path.join(reposRoot, fullName)}`,
      progress: (line) => {
        console.warn(line);
      },
    });
    console.warn(
      `[docker-test] GRADE ${template} ${result.outcome}${result.errorCode ? ` (${result.errorCode})` : ''} in ${Math.round((Date.now() - t0) / 1000)}s`,
    );
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(exitCode).toBe(0);
    const callback = callbacks.get(runId);
    expect(callback, 'callback received').toBeDefined();
    expect(
      verifyBodySignature(env.RUNNER_SHARED_SECRET, callback?.body ?? '', callback?.signature),
    ).toBe(true);
    const received = runnerResultSchema.parse(JSON.parse(callback?.body ?? '{}'));
    expect(received).toEqual(result);
    expect(result.logTail).not.toContain(env.HIDDEN_TESTS_KEY);
    expect(result.logTail).not.toContain('X-Amz-Signature=def');
    return { result, body: callback?.body ?? '' };
  }

  it('API: the sample reference as the candidate passes every hidden test, with signals', async () => {
    const repo = await makeRepo('api', [
      {
        message: 'feat(tasks): create, list, update, delete and filter',
        files: challenge.referenceSolution,
      },
    ]);
    const { result } = await grade('API', repo);
    expect(result.outcome).toBe('completed');
    expect(result.tests.length).toBe(10);
    expect(result.tests.filter((t) => t.status !== 'passed')).toEqual([]);

    const s = result.staticSignals;
    console.warn(JSON.stringify(s, null, 1).slice(0, 3000));
    expect(s?.typescript).toMatchObject({ status: 'ok' });
    expect(s?.eslint).toMatchObject({ status: 'ok', config: 'default' });
    // test/health.test.ts de la plantilla: sin proveedor de cobertura instalado -> null.
    expect(s?.candidateTests).toMatchObject({ status: 'ok', failed: 0, lineCoveragePct: null });
    expect(s?.candidateTests?.passed).toBeGreaterThanOrEqual(1);
    expect(s?.secrets).toEqual({ status: 'ok', total: 0, hits: [] });
    // npm audit necesita red: en local la hay; si no, `error` (nunca tumba la corrida).
    expect(['ok', 'error']).toContain(s?.npmAudit?.status);
    expect(s?.commits?.status).toBe('ok');
    expect(s?.commits?.total).toBe(1);
    expect(s?.commits?.items[0]).toMatchObject({
      sha: repo.sha,
      subject: 'feat(tasks): create, list, update, delete and filter',
      bodyLength: 0,
    });
    expect(s?.commits?.items[0]?.additions).toBeGreaterThan(50);
    expect(result.logTail).toContain('== static signals ==');
  });

  it('API: a planted secret and a TS error are detected and the secret value never leaves', async () => {
    const repo = await makeRepo('api', [
      { message: 'feat(tasks): implement the stories', files: challenge.referenceSolution },
      {
        message: `chore: add key ${AWS_ID}`,
        files: [
          {
            path: 'src/settings.ts',
            // Línea 2: el literal del secreto aparece en el mensaje de tsc (tipo literal).
            content: `export const PAYMENTS_SECRET_KEY = '${PLANTED}';\nexport const mode: 'test' | 'live' = '${PLANTED}';\n`,
          },
        ],
      },
    ]);
    const { result, body } = await grade('API', repo);
    expect(result.outcome).toBe('completed');
    expect(result.tests.filter((t) => t.status !== 'passed')).toEqual([]);

    const s = result.staticSignals;
    expect(s?.secrets?.hits).toContainEqual({
      path: 'src/settings.ts',
      line: 1,
      rule: 'generic-secret-assignment',
    });
    expect(s?.typescript?.status).toBe('ok');
    expect(s?.typescript?.errors).toBeGreaterThanOrEqual(1);
    const diag = s?.typescript?.diagnostics.find((d) => d.path === 'src/settings.ts');
    expect(diag).toMatchObject({ line: 2, code: 'TS2322' });
    expect(diag?.message).toContain('[REDACTED]');
    expect(s?.commits?.total).toBe(2);
    expect(s?.commits?.items[1]?.subject).toBe('chore: add key [REDACTED]');
    // Ni el resultado firmado ni el log llevan los valores.
    for (const text of [body, JSON.stringify(result), result.logTail]) {
      expect(text).not.toContain(PLANTED);
      expect(text).not.toContain(AWS_ID);
    }
  });

  it('FULLSTACK: hidden tests pass and tsc covers both tsconfigs with the repo TypeScript 7', async () => {
    const repo = await makeRepo('fullstack', [
      { message: 'feat: books UI and API', files: fullstack.referenceSolution },
      {
        message: 'refactor: server constant',
        files: [{ path: 'src/server/limits.ts', content: "export const max: number = 'ten';\n" }],
      },
    ]);
    const { result } = await grade('FULLSTACK', repo);
    // El build del template corre `tsc` del server: con un error de TS no compila (start_failed),
    // pero las señales estáticas igual se calculan y viajan en el resultado.
    expect(result.outcome).toBe('error');
    expect(result.errorCode).toBe('start_failed');
    const s = result.staticSignals;
    expect(s?.typescript?.diagnostics).toContainEqual(
      expect.objectContaining({ path: 'src/server/limits.ts', line: 1, code: 'TS2322' }),
    );
    expect(s?.eslint?.status).toBe('ok');
    // La plantilla FULLSTACK no tiene script de tests.
    expect(s?.candidateTests?.status).toBe('skipped');
    expect(s?.commits?.total).toBe(2);
  });

  async function qaRepo(extra: GeneratedFile[] = []): Promise<Repo> {
    const solution = path.join(REPO_ROOT, 'demo-solutions', 'qa-coupons');
    return makeRepo('qa', [
      {
        message: 'test: coupon bugs',
        files: [
          {
            path: 'tests/coupons.test.ts',
            content: await readFile(path.join(solution, 'tests', 'coupons.test.ts'), 'utf8'),
          },
          { path: 'BUGS.md', content: await readFile(path.join(solution, 'BUGS.md'), 'utf8') },
          ...extra,
        ],
      },
    ]);
  }

  /** Lo que calcula la API: fallas detectadas y falsos positivos (por nombre de test). */
  function qaOutcome(result: RunnerResult): { caught: string[]; falsePositives: string[] } {
    const passedOnReference = new Set(
      result.tests.filter((t) => t.status === 'passed').map((t) => t.name),
    );
    const caught = (result.variants ?? [])
      .filter(
        (v) =>
          v.outcome === 'completed' &&
          v.tests.some((t) => t.status === 'failed' && passedOnReference.has(t.name)),
      )
      .map((v) => v.key);
    const falsePositives = result.tests.filter((t) => t.status === 'failed').map((t) => t.name);
    return { caught, falsePositives };
  }

  it('QA: the demo solution catches the 5 bugs with no false positives', async () => {
    const { result } = await grade('QA', await qaRepo());
    expect(result.outcome).toBe('completed');
    console.warn(result.logTail.slice(result.logTail.lastIndexOf('== variants ==')));
    // 8 tests de la solución + el de ejemplo de la plantilla (tests/health.test.ts).
    expect(result.tests.length).toBe(9);
    expect(result.tests.map((t) => t.name)).toContain(
      'tests/coupons.test.ts > HU-1 · Create and look up coupons > [HU-1][AC-2] rejects a coupon above the 90% cap with 400',
    );
    expect(
      result.tests.find((t) => t.name.includes('[HU-2][AC-3] a subtotal exactly')),
    ).toMatchObject({
      storyKey: 'HU-2',
      criterionKey: 'AC-3',
    });
    const { caught, falsePositives } = qaOutcome(result);
    expect(caught).toEqual(qa.bugs.map((b) => b.key));
    expect(falsePositives).toEqual([]);
    expect(result.staticSignals?.commits?.total).toBe(1);
    expect(result.staticSignals?.secrets?.status).toBe('ok');
    // QA no corre tsc/ESLint/npm audit sobre el repo (sus tests no puntúan como código).
    expect(result.staticSignals?.typescript).toBeUndefined();
  });

  it('QA: a test that also fails on the reference is one false positive', async () => {
    const { result } = await grade(
      'QA',
      await qaRepo([
        {
          path: 'tests/wrong.test.ts',
          content: [
            "import { describe, expect, it } from 'vitest';",
            "import { api } from './support/api.js';",
            '',
            "describe('wrong expectation', () => {",
            "  it('[HU-1][AC-1] expects health to fail', async () => {",
            "    const res = await api('GET', '/health');",
            '    expect(res.status).toBe(500);',
            '  });',
            '});',
            '',
          ].join('\n'),
        },
      ]),
    );
    expect(result.outcome).toBe('completed');
    const { caught, falsePositives } = qaOutcome(result);
    expect(falsePositives).toEqual([
      'tests/wrong.test.ts > wrong expectation > [HU-1][AC-1] expects health to fail',
    ]);
    expect(caught).toEqual(qa.bugs.map((b) => b.key));
  });
});
