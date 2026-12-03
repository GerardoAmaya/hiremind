import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  runnerResultSchema,
  type GeneratedChallenge,
  type GeneratedFile,
  type GeneratedQaChallenge,
  type RunnerRequest,
  type RunnerResult,
  type RunnerVariant,
} from '@hiremind/shared';
import { encodeBundle, encryptHiddenTests, verifyBodySignature } from '@hiremind/shared/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SIGNATURE_HEADER } from './callback.js';
import { Docker } from './docker.js';
import {
  loadSampleChallenge,
  loadSampleFullstackChallenge,
  loadSampleQaChallenge,
  qaVariants,
} from './fixture.js';
import { childEnv, parseEnv } from './request.js';
import { runAndReport } from './run.js';

/**
 * Integración de punta a punta con Docker real contra los retos de muestra (API, FULLSTACK y QA):
 * referencia -> todo pasa; plantilla vacía -> todo test de HU falla; app rota -> start_failed;
 * QA (VALIDATE_QA) -> referencia pasa, cada variante de una falla tiene al menos un fallo.
 * Los paquetes y el callback los sirve un servidor HTTP local (como R2 y la API).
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

interface Received {
  body: string;
  signature: string | undefined;
}

describe.skipIf(!dockerAvailable)('runner with Docker (sample fixtures)', () => {
  let server: Server;
  let base = '';
  let challenge: GeneratedChallenge;
  let fullstack: GeneratedChallenge;
  let qa: GeneratedQaChallenge;
  const blobs = new Map<string, Buffer>();
  const callbacks = new Map<string, Received>();

  beforeAll(async () => {
    challenge = await loadSampleChallenge(RUNNER_HOME);
    fullstack = await loadSampleFullstackChallenge(RUNNER_HOME);
    qa = await loadSampleQaChallenge(RUNNER_HOME);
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
  });

  async function run(
    workspaceFiles: readonly GeneratedFile[],
    opts: {
      encryptFor?: string;
      template?: RunnerRequest['template'];
      variants?: RunnerVariant[];
    } = {},
  ): Promise<{ result: RunnerResult; exitCode: number; received: RunnerResult }> {
    const template = opts.template ?? 'API';
    const hiddenTests =
      template === 'FULLSTACK'
        ? fullstack.hiddenTests
        : template === 'QA'
          ? qa.referenceTests
          : challenge.hiddenTests;
    const t0 = Date.now();
    const runId = randomUUID();
    const challengeId = randomUUID();
    blobs.set(`${runId}-bundle`, encodeBundle(workspaceFiles));
    blobs.set(
      `${runId}-tests`,
      Buffer.from(
        encryptHiddenTests(hiddenTests, env.HIDDEN_TESTS_KEY, opts.encryptFor ?? challengeId),
      ),
    );
    const request: RunnerRequest = {
      runId,
      challengeId,
      purpose: template === 'QA' ? 'VALIDATE_QA' : 'VALIDATE_REFERENCE',
      template,
      workspace: { kind: 'bundle', url: `${base}/blob/${runId}-bundle?X-Amz-Signature=abc` },
      hiddenTestsUrl: `${base}/blob/${runId}-tests?X-Amz-Signature=def`,
      callbackUrl: `${base}/callback/${runId}`,
    };
    if (opts.variants) request.variants = opts.variants;
    const { result, exitCode } = await runAndReport(request, env, process.env, {
      runnerHome: RUNNER_HOME,
      healthTimeoutMs: 30_000,
      progress: (line) => {
        console.warn(line);
      },
    });
    console.warn(
      `[docker-test] ${template} ${result.outcome}${result.errorCode ? ` (${result.errorCode})` : ''} in ${Math.round((Date.now() - t0) / 1000)}s`,
    );
    const callback = callbacks.get(runId);
    expect(callback, 'callback received').toBeDefined();
    expect(
      verifyBodySignature(env.RUNNER_SHARED_SECRET, callback?.body ?? '', callback?.signature),
    ).toBe(true);
    const received = runnerResultSchema.parse(JSON.parse(callback?.body ?? '{}'));
    expect(received).toEqual(result);
    expect(result.logTail).not.toContain(env.HIDDEN_TESTS_KEY);
    expect(result.logTail).not.toContain('X-Amz-Signature=abc');
    return { result, exitCode, received };
  }

  it('QA VALIDATE_QA: reference passes, every bug is caught, ALL_BUGS starts, a bad variant errors', async () => {
    const variants: RunnerVariant[] = [
      ...qaVariants(qa),
      // Variante cuyo find no existe en la referencia: error sin arrancar nada.
      {
        key: 'BUG-99',
        replacements: [{ path: 'src/pricing.ts', find: 'this text is not there', replace: '' }],
      },
    ];
    const { result, exitCode } = await run(qa.referenceApp, { template: 'QA', variants });
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(result.outcome).toBe('completed');
    expect(exitCode).toBe(0);
    expect(result.tests.length).toBe(18);
    expect(result.tests.filter((t) => t.status !== 'passed')).toEqual([]);

    console.warn(result.logTail.slice(result.logTail.lastIndexOf('== variants ==')));
    const byKey = new Map((result.variants ?? []).map((v) => [v.key, v]));
    expect([...byKey.keys()]).toEqual(variants.map((v) => v.key));
    for (const bug of qa.bugs) {
      const v = byKey.get(bug.key);
      expect(v?.outcome, bug.key).toBe('completed');
      const failed = (v?.tests ?? []).filter((t) => t.status === 'failed');
      expect(failed.length, `${bug.key} is caught`).toBeGreaterThanOrEqual(1);
      // Al menos uno de los tests que la detectan es del criterio al que apunta la falla.
      expect(
        failed.some((t) => t.storyKey === bug.storyKey && t.criterionKey === bug.criterionKey),
        `${bug.key} caught by ${bug.storyKey} ${bug.criterionKey}`,
      ).toBe(true);
    }
    const all = byKey.get('ALL_BUGS');
    expect(all?.outcome).toBe('completed');
    expect(all?.tests.length).toBe(18);
    expect(byKey.get('BUG-99')).toEqual({
      key: 'BUG-99',
      outcome: 'error',
      errorCode: 'internal',
      tests: [],
    });
    expect(result.logTail).toContain('BUG-99: error (internal): find_not_found: src/pricing.ts');
    expect(result.logTail).not.toContain('this text is not there');
  });

  it('reference solution: every hidden test passes', async () => {
    const { result, exitCode } = await run(challenge.referenceSolution);
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(result.outcome).toBe('completed');
    expect(exitCode).toBe(0);
    expect(result.tests.length).toBe(10);
    expect(result.tests.filter((t) => t.status !== 'passed')).toEqual([]);
    expect(new Set(result.tests.map((t) => t.storyKey))).toEqual(new Set(['HU-1', 'HU-2', 'HU-3']));
  });

  it('empty template: every HU test fails', async () => {
    const { result, exitCode } = await run([]);
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(result.outcome).toBe('completed');
    expect(exitCode).toBe(0);
    const huTests = result.tests.filter((t) => t.storyKey !== null);
    expect(huTests.length).toBe(10);
    expect(huTests.filter((t) => t.status !== 'failed')).toEqual([]);
    expect(huTests.every((t) => (t.message ?? '').length <= 500)).toBe(true);
  });

  it('broken app: reports start_failed', async () => {
    const { result, exitCode } = await run([
      { path: 'src/server.ts', content: "throw new Error('boom on startup');\n" },
    ]);
    expect(result.outcome).toBe('error');
    expect(result.errorCode).toBe('start_failed');
    expect(result.tests).toEqual([]);
    expect(result.logTail).toContain('boom on startup');
    expect(exitCode).toBe(0);
  });

  it('hidden tests encrypted for another challenge: reports tests_unreadable', async () => {
    const { result, exitCode } = await run(challenge.referenceSolution, {
      encryptFor: randomUUID(),
    });
    expect(result.errorCode).toBe('tests_unreadable');
    expect(exitCode).toBe(0);
  });

  it('FULLSTACK reference solution: every hidden test passes', async () => {
    const { result, exitCode } = await run(fullstack.referenceSolution, { template: 'FULLSTACK' });
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(result.outcome).toBe('completed');
    expect(exitCode).toBe(0);
    expect(result.tests.length).toBe(9);
    expect(result.tests.filter((t) => t.status !== 'passed')).toEqual([]);
    expect(new Set(result.tests.map((t) => t.storyKey))).toEqual(new Set(['HU-1', 'HU-2', 'HU-3']));
    expect(result.logTail).toContain('9/9 hidden tests passed');
  });

  it('FULLSTACK bare template: every HU test fails', async () => {
    const { result, exitCode } = await run([], { template: 'FULLSTACK' });
    if (result.outcome !== 'completed') console.warn(result.logTail);
    expect(result.outcome).toBe('completed');
    expect(exitCode).toBe(0);
    const huTests = result.tests.filter((t) => t.storyKey !== null);
    expect(huTests.length).toBe(9);
    expect(huTests.filter((t) => t.status !== 'failed')).toEqual([]);
    expect(huTests.every((t) => (t.message ?? '').length <= 500)).toBe(true);
    expect(huTests.some((t) => (t.message ?? '').includes('\u001b'))).toBe(false);
  });

  it('FULLSTACK build failure: reports start_failed', async () => {
    const { result, exitCode } = await run(
      [
        {
          path: 'src/server/routes.ts',
          content: 'export const broken: number = "not a number";\n',
        },
      ],
      { template: 'FULLSTACK' },
    );
    expect(result.outcome).toBe('error');
    expect(result.errorCode).toBe('start_failed');
    expect(result.tests).toEqual([]);
    expect(result.logTail).toContain('npm run build exited');
    expect(exitCode).toBe(0);
  });
});
