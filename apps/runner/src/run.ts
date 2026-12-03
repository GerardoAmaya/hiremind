import { randomBytes } from 'node:crypto';
import { access, chmod, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  RUNNER_MAX_SECONDS,
  type RunnerRequest,
  type RunnerResult,
  type TestCaseResult,
} from '@hiremind/shared';
import { decryptHiddenTests } from '@hiremind/shared/node';
import { postResult, type PostResultOptions } from './callback.js';
import { Docker } from './docker.js';
import { DownloadError, downloadCapped } from './download.js';
import { UnsafePathError, writeFilesInside } from './fs-safe.js';
import { buildLogTail, createRedactor, type Redactor } from './redact.js';
import { TestsUnreadableError } from './report.js';
import { childEnv, type RunnerEnv } from './request.js';
import {
  APP_PORT,
  appArgs,
  NPM_CI,
  testsArgs,
  workspaceStepArgs,
  type StepContext,
} from './steps.js';
import { strategyFor, type TemplateStrategy } from './strategy.js';
import {
  describeVariant,
  prepareVariant,
  ReplacementError,
  variantResult,
  type VariantResult,
} from './variants.js';
import { DOWNLOAD_TIMEOUT_MS, prepareWorkspace, WorkspaceError } from './workspace.js';

/**
 * Orquestación de una corrida:
 *   workspace -> tests ocultos -> imágenes -> npm ci (con red) -> build (sin red, si la
 *   plantilla lo pide) -> app + tests en red interna (sin internet) -> resultado.
 * Lo que cambia por plantilla (imagen y reporte de tests, build) viene de strategy.ts.
 * VALIDATE_QA (plantilla QA) agrega, tras la referencia, una pasada por variante con fallas
 * sembradas: copia del workspace con los reemplazos, el mismo node_modules en solo lectura, un
 * contenedor nuevo y los mismos tests ocultos (ver docs/qa.md).
 * Siempre limpia contenedores, red y temporales.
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
  buildTimeoutMs?: number;
  healthTimeoutMs?: number;
  testsTimeoutMs?: number;
  /** Progreso para el log del proceso (stderr). Nunca recibe secretos ni la petición. */
  progress?: (line: string) => void;
}

const HIDDEN_TESTS_MAX_BYTES = 1024 * 1024;
const LOG_MAX_CHARS = 64 * 1024;
/** Margen final para limpiar y entregar el callback: ninguna variante empieza dentro de él. */
export const VARIANT_RESERVE_MS = 30_000;
/** Con menos presupuesto que esto una variante no se intenta (queda en `timeout`). */
export const VARIANT_MIN_BUDGET_MS = 15_000;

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

interface PreparedVariant {
  key: string;
  index: number;
  dir: string;
  /** Motivo si los reemplazos no se pudieron aplicar (la variante no se ejecuta). */
  error: string | null;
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
    build: `hm-${suffix}-build`,
    app: `hm-${suffix}-app`,
    tests: `hm-${suffix}-tests`,
  };
  // Todo contenedor que se crea queda aquí para la limpieza final (también los de variantes).
  const containers = new Set<string>(Object.values(names));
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
  let variants: VariantResult[] | undefined;
  let failure: { code: ErrorCode; message: string } | null = null;

  try {
    const strategy = checkPlan(req, strategyFor(req.template));
    const workspace = path.join(tmp, 'workspace');
    const hidden = path.join(tmp, 'hidden');
    await mkdir(hidden, { mode: 0o755 });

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

    // Variantes antes de instalar: son copias sin node_modules y un reemplazo inválido se sabe ya.
    const prepared: PreparedVariant[] = [];
    if (req.purpose === 'VALIDATE_QA') {
      step('variants');
      for (const [index, variant] of (req.variants ?? []).entries()) {
        const dir = path.join(tmp, 'variants', String(index));
        try {
          await prepareVariant(workspace, dir, variant);
          prepared.push({ key: variant.key, index, dir, error: null });
          log.append(`${variant.key}: ${variant.replacements.length} replacement(s) applied`);
        } catch (err) {
          checkAborted();
          // El motivo (find_not_found, overlapping...) va al log; el contenido nunca.
          const reason = err instanceof ReplacementError ? err.message : 'copy_failed';
          prepared.push({ key: variant.key, index, dir, error: reason });
          log.append(`${variant.key}: invalid variant (${reason})`);
        }
      }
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
      // La IA puede nombrarlos `hidden-tests/x.test.ts` o `x.test.ts` (o `.spec.ts`): ambos van a la raíz.
      const normalized = files.map((f) => ({
        path: f.path.replace(/^(hidden-tests|reference-tests)\//, ''),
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
      strategy.tests.imageRepository,
      path.join(options.runnerHome, 'docker', strategy.tests.contextDir),
    );
    log.append(appImage.log + testsImage.log);
    checkAborted();

    step('install');
    try {
      await access(path.join(workspace, 'package-lock.json'));
    } catch {
      throw new RunFailure('install_failed', 'package-lock.json is missing');
    }
    const steps: StepContext = { workspace, appImage: appImage.tag, hostUser: hostUser() };
    // Con red y sin scripts de instalación: solo baja lo del lockfile. Una sola vez por corrida:
    // las variantes reutilizan este node_modules en solo lectura.
    const install = await docker.exec(
      workspaceStepArgs(steps, names.install, 'bridge', NPM_CI),
      options.installTimeoutMs ?? 4 * 60_000,
    );
    log.append(install.stdout + install.stderr);
    checkAborted();
    if (install.timedOut) throw new RunFailure('install_failed', 'npm ci timed out');
    if (install.code !== 0) throw new RunFailure('install_failed', `npm ci exited ${install.code}`);

    if (strategy.build) {
      step('build');
      // Sin red: compilar no necesita internet y así no puede exfiltrar nada.
      const build = await docker.exec(
        workspaceStepArgs(steps, names.build, 'none', strategy.build),
        options.buildTimeoutMs ?? 3 * 60_000,
      );
      log.append(build.stdout + build.stderr);
      checkAborted();
      if (build.timedOut) throw new RunFailure('start_failed', 'build timed out');
      if (build.code !== 0) {
        throw new RunFailure('start_failed', `${strategy.build.join(' ')} exited ${build.code}`);
      }
    }

    step('start');
    const net = await docker.exec(['network', 'create', '--internal', network], 30_000);
    if (net.code !== 0) throw new Error(`network_create_failed: ${net.stderr}`);
    networkCreated = true;
    const pass: PassContext = {
      docker,
      strategy,
      network,
      testsImage: testsImage.tag,
      hidden,
      log,
      redact,
      checkAborted,
    };
    tests = await startAndTest(pass, {
      step: steps,
      appName: names.app,
      testsName: names.tests,
      outDir: path.join(tmp, 'out', 'reference'),
      healthMs: options.healthTimeoutMs ?? 60_000,
      testsMs: () => options.testsTimeoutMs ?? strategy.tests.timeoutMs,
      onStarted: () => {
        step('tests');
      },
    });
    const passed = tests.filter((t) => t.status === 'passed').length;
    log.section('summary');
    log.append(`${passed}/${tests.length} hidden tests passed`);

    if (req.purpose === 'VALIDATE_QA' && strategy.variants) {
      // El alias challenge-app debe resolver a una sola app: la referencia se va antes.
      await docker.removeContainers([names.app]);
      const { results, notes } = await runVariants(pass, prepared, {
        steps,
        nodeModules: path.join(workspace, 'node_modules'),
        limits: strategy.variants,
        deadline: started + maxMs - VARIANT_RESERVE_MS,
        out: path.join(tmp, 'out'),
        names: (i) => {
          const pair = { app: `hm-${suffix}-v${i}-app`, tests: `hm-${suffix}-v${i}-tests` };
          containers.add(pair.app).add(pair.tests);
          return pair;
        },
        step,
        signal,
      });
      variants = results;
      log.section('variants');
      for (const v of results) {
        const note = notes.get(v.key);
        log.append(note ? `${describeVariant(v)}: ${note}` : describeVariant(v));
      }
    }
  } catch (err) {
    if (signal.aborted) failure = { code: 'timeout', message: 'run exceeded the time limit' };
    else failure = { code: errorCodeOf(err), message: (err as Error).message };
    log.section('error');
    log.append(`${failure.code}: ${failure.message}`);
    progress(`[runner] error: ${failure.code}`);
  } finally {
    clearTimeout(overall);
    await docker.removeContainers([...containers]);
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
  // Solo VALIDATE_QA y solo si la referencia corrió: sin referencia las variantes no dicen nada.
  if (!failure && variants) result.variants = variants;
  return result;
}

function errorCodeOf(err: unknown): ErrorCode {
  if (err instanceof RunFailure) return err.code;
  if (err instanceof TestsUnreadableError) return 'tests_unreadable';
  return 'internal';
}

/**
 * Valida que la plantilla sepa correr el propósito pedido. Las variantes son exclusivas de
 * VALIDATE_QA, que solo trabaja sobre un paquete (la app de referencia), nunca sobre un repo.
 */
export function checkPlan(req: RunnerRequest, strategy: TemplateStrategy | null): TemplateStrategy {
  if (!strategy) throw new RunFailure('internal', `template_not_supported: ${req.template}`);
  if (!strategy.purposes.includes(req.purpose)) {
    throw new RunFailure('internal', `purpose_not_supported: ${req.purpose} for ${req.template}`);
  }
  if (req.purpose !== 'VALIDATE_QA') {
    if (req.variants !== undefined)
      throw new RunFailure('internal', 'variants_only_for_validate_qa');
    return strategy;
  }
  if (!strategy.variants) throw new RunFailure('internal', 'variants_not_supported');
  if (req.workspace.kind !== 'bundle') throw new RunFailure('internal', 'validate_qa_needs_bundle');
  const keys = (req.variants ?? []).map((v) => v.key);
  if (new Set(keys).size !== keys.length) throw new RunFailure('internal', 'duplicate_variant_key');
  return strategy;
}

interface PassContext {
  docker: Docker;
  strategy: TemplateStrategy;
  network: string;
  testsImage: string;
  hidden: string;
  log: LogSink;
  redact: Redactor;
  checkAborted: () => void;
}

/**
 * Las variantes, en serie (comparten el alias challenge-app y el límite de CPU del runner). Cada
 * una tiene topes reducidos y además nunca pasa del `deadline` común; si ya no queda presupuesto
 * se marca `timeout` sin arrancarla. Un fallo de una variante no tumba la corrida.
 */
async function runVariants(
  pass: PassContext,
  prepared: readonly PreparedVariant[],
  opts: {
    steps: StepContext;
    nodeModules: string;
    limits: NonNullable<TemplateStrategy['variants']>;
    deadline: number;
    out: string;
    names: (index: number) => { app: string; tests: string };
    step: (name: string) => void;
    signal: AbortSignal;
  },
): Promise<{ results: VariantResult[]; notes: Map<string, string> }> {
  const results: VariantResult[] = [];
  // Motivo de cada variante en error, para el resumen final (lo único que sobrevive en la cola).
  const notes = new Map<string, string>();
  for (const v of prepared) {
    if (v.error !== null) {
      notes.set(v.key, v.error);
      results.push(variantResult(v.key, { errorCode: 'internal' }));
      continue;
    }
    const budget = opts.deadline - Date.now();
    if (budget < VARIANT_MIN_BUDGET_MS) {
      notes.set(v.key, 'skipped, no time left');
      results.push(variantResult(v.key, { errorCode: 'timeout' }));
      continue;
    }
    opts.step(`variant ${v.key}`);
    const names = opts.names(v.index);
    try {
      const tests = await startAndTest(pass, {
        step: { ...opts.steps, workspace: v.dir, nodeModules: opts.nodeModules },
        appName: names.app,
        testsName: names.tests,
        outDir: path.join(opts.out, `v${v.index}`),
        healthMs: Math.min(opts.limits.healthTimeoutMs, budget),
        // Lo que quede del presupuesto tras el arranque, con el tope por variante.
        testsMs: () =>
          Math.min(opts.limits.testsTimeoutMs, Math.max(5_000, opts.deadline - Date.now())),
        quiet: true,
      });
      results.push(variantResult(v.key, { tests }));
    } catch (err) {
      if (opts.signal.aborted) throw err;
      notes.set(v.key, (err as Error).message);
      results.push(variantResult(v.key, { errorCode: errorCodeOf(err) }));
    } finally {
      await pass.docker.removeContainers([names.app, names.tests]);
    }
  }
  return { results, notes };
}

/**
 * Una pasada: arranca la app (contenedor nuevo, red interna, solo lectura), espera /health y
 * corre los tests ocultos. Lanza RunFailure (start_failed, timeout, tests_unreadable) o
 * TestsUnreadableError; quien llama decide si eso tumba la corrida (referencia) o solo la
 * variante.
 */
async function startAndTest(
  ctx: PassContext,
  opts: {
    step: StepContext;
    appName: string;
    testsName: string;
    outDir: string;
    healthMs: number;
    /** Se evalúa tras el arranque, para descontar lo que tardó. */
    testsMs: () => number;
    onStarted?: () => void;
    quiet?: boolean;
  },
): Promise<TestCaseResult[]> {
  const { docker, strategy, log, checkAborted } = ctx;
  await mkdir(opts.outDir, { recursive: true });
  // El contenedor de tests (usuario sin privilegios) escribe aquí su reporte JSON.
  await chmod(opts.outDir, 0o777);

  const app = await docker.exec(appArgs(opts.step, opts.appName, ctx.network), 60_000);
  checkAborted();
  if (app.code !== 0) throw new RunFailure('start_failed', `app container: ${app.stderr.trim()}`);
  const health = await docker.exec(
    ['exec', opts.appName, 'node', '-e', HEALTH_SCRIPT, String(opts.healthMs)],
    opts.healthMs + 15_000,
  );
  checkAborted();
  if (health.code !== 0) {
    await appendAppLogs(docker, opts.appName, log);
    throw new RunFailure('start_failed', 'GET /health did not answer 200');
  }
  if (!opts.quiet) log.append('GET /health -> 200');
  opts.onStarted?.();

  // Un código de salida distinto de 0 solo dice que algún test falló: manda el reporte.
  const run = await docker.exec(
    testsArgs(strategy, {
      name: opts.testsName,
      network: ctx.network,
      image: ctx.testsImage,
      hiddenDir: ctx.hidden,
      outDir: opts.outDir,
    }),
    opts.testsMs(),
  );
  // En modo `quiet` (variantes) la salida solo va al log si algo salió mal: el log devuelto es
  // una cola de 8000 caracteres y no debe llenarse con N copias de lo mismo.
  const verbose = async (): Promise<void> => {
    log.append(run.stdout + run.stderr);
    await appendAppLogs(docker, opts.appName, log);
  };
  if (!opts.quiet) await verbose();
  checkAborted();
  if (run.timedOut) {
    if (opts.quiet) await verbose();
    throw new RunFailure('timeout', 'hidden tests timed out');
  }

  let raw: string;
  try {
    raw = await readFile(path.join(opts.outDir, strategy.tests.reportFile), 'utf8');
  } catch {
    if (opts.quiet) await verbose();
    throw new RunFailure('tests_unreadable', 'the tests did not write a report');
  }
  return strategy.parseReport(raw, ctx.redact);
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
