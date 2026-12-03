import { randomBytes } from 'node:crypto';
import { access, chmod, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RUNNER_MAX_SECONDS, type RunnerRequest, type RunnerResult } from '@hiremind/shared';
import { decryptHiddenTests } from '@hiremind/shared/node';
import { postResult, type PostResultOptions } from './callback.js';
import { Docker, SANDBOX_FLAGS } from './docker.js';
import { DownloadError, downloadCapped } from './download.js';
import { UnsafePathError, writeFilesInside } from './fs-safe.js';
import { parseVitestReport, TestsUnreadableError, toTestCases } from './report.js';
import { buildLogTail, createRedactor } from './redact.js';
import { childEnv, type RunnerEnv } from './request.js';
import { DOWNLOAD_TIMEOUT_MS, prepareWorkspace, WorkspaceError } from './workspace.js';

/**
 * Orquestación de una corrida:
 *   workspace -> tests ocultos -> imágenes -> npm ci (con red) -> app + tests en red interna
 *   (sin internet) -> resultado. Siempre limpia contenedores, red y temporales.
 */

type ErrorCode = NonNullable<RunnerResult['errorCode']>;

class RunFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface RunOptions {
  /** Raíz de apps/runner (templates/, docker/). */
  runnerHome: string;
  maxSeconds?: number;
  installTimeoutMs?: number;
  healthTimeoutMs?: number;
  testsTimeoutMs?: number;
  /** Progreso para el log del proceso (stderr). Nunca recibe secretos ni la petición. */
  progress?: (line: string) => void;
}

const APP_PORT = 3000;
const HIDDEN_TESTS_MAX_BYTES = 1024 * 1024;
const LOG_MAX_CHARS = 64 * 1024;

/** Espera /health desde dentro del contenedor de la app (la red interna no se publica al host). */
const HEALTH_SCRIPT = `
const deadline = Date.now() + Number(process.argv[1]);
(async () => {
  for (;;) {
    try {
      const r = await fetch('http://127.0.0.1:${APP_PORT}/health', { signal: AbortSignal.timeout(2000) });
      if (r.status === 200) process.exit(0);
    } catch {}
    if (Date.now() > deadline) process.exit(1);
    await new Promise((r) => setTimeout(r, 250));
  }
})();
`;

class LogSink {
  private text = '';
  section(name: string): void {
    this.append(`\n== ${name} ==\n`);
  }
  append(chunk: string): void {
    if (!chunk) return;
    this.text += chunk.endsWith('\n') ? chunk : `${chunk}\n`;
    if (this.text.length > LOG_MAX_CHARS) this.text = this.text.slice(-LOG_MAX_CHARS);
  }
  toString(): string {
    return this.text;
  }
}

function hostUser(): string {
  // En Linux (Actions) npm ci escribe node_modules con el usuario del host, así se puede borrar.
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid === undefined || gid === undefined ? '1000:1000' : `${uid}:${gid}`;
}

export async function executeRun(
  req: RunnerRequest,
  env: RunnerEnv,
  processEnv: NodeJS.ProcessEnv,
  options: RunOptions,
): Promise<RunnerResult> {
  const started = Date.now();
  const progress = options.progress ?? (() => undefined);
  const redact = createRedactor([env.HIDDEN_TESTS_KEY, env.RUNNER_SHARED_SECRET, env.GITHUB_TOKEN]);
  const log = new LogSink();
  const controller = new AbortController();
  const maxMs = (options.maxSeconds ?? RUNNER_MAX_SECONDS) * 1000;
  const overall = setTimeout(() => {
    controller.abort();
  }, maxMs);
  const signal = controller.signal;
  const docker = new Docker({
    bin: env.RUNNER_DOCKER_BIN ?? 'docker',
    env: childEnv(processEnv),
    signal,
  });

  const suffix = `${req.runId.slice(0, 8)}-${randomBytes(3).toString('hex')}`;
  const names = {
    install: `hm-${suffix}-install`,
    app: `hm-${suffix}-app`,
    tests: `hm-${suffix}-tests`,
  };
  const network = `hm-${suffix}-net`;
  let networkCreated = false;
  const tmp = await mkdtemp(path.join(tmpdir(), 'hm-run-'));

  const step = (name: string): void => {
    progress(`[runner] ${name} (+${Math.round((Date.now() - started) / 1000)}s)`);
    log.section(name);
  };
  const checkAborted = (): void => {
    if (signal.aborted) throw new RunFailure('timeout', 'run exceeded the time limit');
  };

  let tests: RunnerResult['tests'] = [];
  let failure: { code: ErrorCode; message: string } | null = null;

  try {
    const workspace = path.join(tmp, 'workspace');
    const hidden = path.join(tmp, 'hidden');
    const out = path.join(tmp, 'out');
    await mkdir(hidden, { mode: 0o755 });
    await mkdir(out);
    // El contenedor de tests (uid 1000) escribe aquí su reporte JSON.
    await chmod(out, 0o777);

    step('workspace');
    try {
      await prepareWorkspace(req, workspace, {
        runnerHome: options.runnerHome,
        githubToken: env.GITHUB_TOKEN,
        env: childEnv(processEnv),
        signal,
        log: (l) => {
          log.append(l);
        },
      });
    } catch (err) {
      checkAborted();
      if (err instanceof UnsafePathError)
        throw new RunFailure('internal', 'workspace: unsafe path');
      if (err instanceof WorkspaceError || err instanceof DownloadError) {
        throw new RunFailure('internal', `workspace: ${err.message}`);
      }
      throw new RunFailure('internal', 'workspace: invalid bundle');
    }

    step('hidden tests');
    let blob: Buffer;
    try {
      blob = await downloadCapped(req.hiddenTestsUrl, {
        maxBytes: HIDDEN_TESTS_MAX_BYTES,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        signal,
      });
    } catch (err) {
      checkAborted();
      throw new RunFailure('internal', `hidden tests: ${(err as Error).message}`);
    }
    try {
      const files = decryptHiddenTests(
        blob.toString('utf8'),
        env.HIDDEN_TESTS_KEY,
        req.challengeId,
      );
      // La IA puede nombrarlos `hidden-tests/x.test.ts` o `x.test.ts`: ambos van a la raíz.
      const normalized = files.map((f) => ({
        path: f.path.replace(/^hidden-tests\//, ''),
        content: f.content,
      }));
      await writeFilesInside(hidden, normalized);
      log.append(`hidden tests: ${normalized.length} file(s)`);
    } catch {
      throw new RunFailure('tests_unreadable', 'hidden tests: cannot decrypt or decode');
    }

    step('images');
    const appImage = await docker.ensureImage(
      'hiremind-runner-app',
      path.join(options.runnerHome, 'docker', 'app'),
    );
    const testsImage = await docker.ensureImage(
      'hiremind-runner-tests',
      path.join(options.runnerHome, 'docker', 'tests'),
    );
    log.append(appImage.log + testsImage.log);
    checkAborted();

    step('install');
    try {
      await access(path.join(workspace, 'package-lock.json'));
    } catch {
      throw new RunFailure('install_failed', 'package-lock.json is missing');
    }
    // Con red (bridge por defecto) y sin scripts de instalación: solo baja lo del lockfile.
    const install = await docker.exec(
      [
        'run',
        '--rm',
        '--name',
        names.install,
        '--read-only',
        '--tmpfs',
        '/tmp:rw,nosuid,nodev,size=1g',
        '--user',
        hostUser(),
        ...SANDBOX_FLAGS,
        '-v',
        `${workspace}:/app`,
        '-w',
        '/app',
        '-e',
        'HOME=/tmp',
        '-e',
        'npm_config_cache=/tmp/.npm',
        appImage.tag,
        'npm',
        'ci',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--loglevel=warn',
      ],
      options.installTimeoutMs ?? 4 * 60_000,
    );
    log.append(install.stdout + install.stderr);
    checkAborted();
    if (install.timedOut) throw new RunFailure('install_failed', 'npm ci timed out');
    if (install.code !== 0) throw new RunFailure('install_failed', `npm ci exited ${install.code}`);

    step('start');
    const net = await docker.exec(['network', 'create', '--internal', network], 30_000);
    if (net.code !== 0) throw new Error(`network_create_failed: ${net.stderr}`);
    networkCreated = true;
    const app = await docker.exec(
      [
        'run',
        '-d',
        '--name',
        names.app,
        '--network',
        network,
        '--network-alias',
        'app',
        '--read-only',
        '--tmpfs',
        '/tmp:rw,nosuid,nodev,size=256m',
        '--user',
        '1000:1000',
        ...SANDBOX_FLAGS,
        '-v',
        `${workspace}:/app:ro`,
        '-w',
        '/app',
        '-e',
        `PORT=${APP_PORT}`,
        '-e',
        'NODE_ENV=production',
        appImage.tag,
        'npm',
        'start',
      ],
      60_000,
    );
    checkAborted();
    if (app.code !== 0) throw new RunFailure('start_failed', `app container: ${app.stderr.trim()}`);
    const healthMs = options.healthTimeoutMs ?? 60_000;
    const health = await docker.exec(
      ['exec', names.app, 'node', '-e', HEALTH_SCRIPT, String(healthMs)],
      healthMs + 15_000,
    );
    checkAborted();
    if (health.code !== 0) {
      await appendAppLogs(docker, names.app, log);
      throw new RunFailure('start_failed', 'GET /health did not answer 200');
    }
    log.append('GET /health -> 200');

    step('tests');
    const run = await docker.exec(
      [
        'run',
        '--rm',
        '--name',
        names.tests,
        '--network',
        network,
        '--read-only',
        '--tmpfs',
        '/tmp:rw,nosuid,nodev,size=256m',
        '--user',
        '1000:1000',
        ...SANDBOX_FLAGS,
        '-v',
        `${hidden}:/runner/tests:ro`,
        '-v',
        `${out}:/out`,
        '-e',
        `CHALLENGE_BASE_URL=http://app:${APP_PORT}`,
        testsImage.tag,
      ],
      options.testsTimeoutMs ?? 4 * 60_000,
    );
    log.append(run.stdout + run.stderr);
    checkAborted();
    if (run.timedOut) throw new RunFailure('timeout', 'hidden tests timed out');
    await appendAppLogs(docker, names.app, log);

    let raw: string;
    try {
      raw = await readFile(path.join(out, 'results.json'), 'utf8');
    } catch {
      throw new RunFailure('tests_unreadable', 'vitest did not write a report');
    }
    tests = toTestCases(parseVitestReport(raw), redact);
    const passed = tests.filter((t) => t.status === 'passed').length;
    log.section('summary');
    log.append(`${passed}/${tests.length} hidden tests passed`);
  } catch (err) {
    if (signal.aborted) failure = { code: 'timeout', message: 'run exceeded the time limit' };
    else if (err instanceof RunFailure) failure = { code: err.code, message: err.message };
    else if (err instanceof TestsUnreadableError) {
      failure = { code: 'tests_unreadable', message: err.message };
    } else failure = { code: 'internal', message: (err as Error).message };
    log.section('error');
    log.append(`${failure.code}: ${failure.message}`);
    progress(`[runner] error: ${failure.code}`);
  } finally {
    clearTimeout(overall);
    await docker.removeContainers(Object.values(names));
    if (networkCreated) await docker.removeNetwork(network);
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }

  const result: RunnerResult = {
    runId: req.runId,
    outcome: failure ? 'error' : 'completed',
    tests: failure ? [] : tests,
    durationMs: Date.now() - started,
    logTail: buildLogTail(log.toString(), redact),
  };
  if (failure) result.errorCode = failure.code;
  return result;
}

async function appendAppLogs(docker: Docker, name: string, log: LogSink): Promise<void> {
  const logs = await docker.exec(['logs', '--tail', '200', name], 15_000, 64 * 1024);
  log.section('app logs');
  log.append(logs.stdout + logs.stderr);
}

export interface RunAndReportResult {
  result: RunnerResult;
  /** 0: resultado entregado; 1: error interno (entregado); 3: no se pudo entregar. */
  exitCode: number;
}

export async function runAndReport(
  req: RunnerRequest,
  env: RunnerEnv,
  processEnv: NodeJS.ProcessEnv,
  options: RunOptions & { callback?: PostResultOptions },
): Promise<RunAndReportResult> {
  const result = await executeRun(req, env, processEnv, options);
  try {
    await postResult(req.callbackUrl, result, env.RUNNER_SHARED_SECRET, options.callback);
  } catch (err) {
    options.progress?.(`[runner] ${(err as Error).message}`);
    return { result, exitCode: 3 };
  }
  return { result, exitCode: result.errorCode === 'internal' ? 1 : 0 };
}
