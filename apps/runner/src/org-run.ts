import { randomBytes } from 'node:crypto';
import { access, lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  GENERATED_BUNDLE_MAX_BYTES,
  ORG_REPO_INSTALL_TIMEOUT_SECONDS,
  ORG_REPO_MAX_ARCHIVE_BYTES,
  ORG_REPO_MAX_EXTRACTED_BYTES,
  ORG_REPO_MAX_FILES,
  ORG_REPO_START_TIMEOUT_SECONDS,
  OWN_TESTS_TIMEOUT_SECONDS,
  RUNNER_MAX_SECONDS,
  type RunnerOrgRepo,
  type RunnerRequest,
  type RunnerResult,
  type StaticSignals,
  type TestCaseResult,
} from '@hiremind/shared';
import { decodeBundle } from '@hiremind/shared/node';
import { collectCommits } from './commits.js';
import { Docker } from './docker.js';
import { DownloadError, downloadCapped } from './download.js';
import { isInside, resolveInside, UnsafePathError, writeFilesInside } from './fs-safe.js';
import {
  downloadRepoTarball,
  GithubAppError,
  mintInstallationToken,
  type GithubAppCredentials,
} from './github-app.js';
import { runStaticAnalysis } from './grade.js';
import { orgInstall, orgStartAndTest, type OrgLifecycleContext } from './org-lifecycle.js';
import {
  checkOrgRepoPlan,
  checkReferenceWrites,
  checkRepoConfig,
  describeConfigCheck,
  notApplicableSignals,
  OrgRepoPlanError,
  SIGNALS_BY_RUNTIME,
  type ConfigCheck,
} from './org-repo.js';
import { RUNTIME_IMAGES, type OrgStepContext } from './org-steps.js';
import { prepareMountPoint, restoreHiddenTests, type OwnTestsPlan } from './own-tests.js';
import { buildLogTail, createRedactor, type Redactor } from './redact.js';
import { childEnv, type RunnerEnv } from './request.js';
import type { RunOptions } from './run.js';
import {
  AUDIT_TIMEOUT_MS,
  errorCodeOf,
  hostUser,
  loadHiddenTests,
  LogSink,
  RunFailure,
  VARIANT_RESERVE_MS,
  type ErrorCode,
} from './run-common.js';
import { scanSecrets } from './secrets.js';
import { auditError, describeSignals, finalizeSignals, parseAuditOutput } from './signals.js';
import { auditArgs, type StepContext } from './steps.js';
import { ORG_REPO_STRATEGY } from './strategy.js';
import { extractRepoTarball, ArchiveError } from './tarball.js';
import {
  DOWNLOAD_TIMEOUT_MS,
  gitEnv,
  prepareWorkspace,
  WorkspaceError,
  type PrepareContext,
} from './workspace.js';

/**
 * F4.6 · Corrida sobre el repo propio de una empresa (`orgRepo` en la petición).
 *
 *   plan -> workspace -> hiremind.yml (relectura) -> [secretos] -> tests ocultos -> imágenes
 *   -> install (con red) [+ npm audit] -> start/health/tests (red interna) -> [señales] -> resultado
 *
 * - VALIDATE_REFERENCE / VALIDATE_TEMPLATE: snapshot del commit fijado (tarball con un token de la
 *   instalación de la empresa) + escrituras del paquete (referencia o vacío).
 * - GRADE: repo del candidato en el SHA entregado (token de la instalación del workspace si viene,
 *   si no GITHUB_TOKEN de la organización de retos) + señales que apliquen al runtime.
 * La config SIEMPRE es la de la petición (validada al fijar el commit); la del repo solo se relee
 * para dejar evidencia si difiere. Ver docs/org-repo.md.
 */

/** Token de instalación (solo lectura de contenido) limitado a `repoFullName`. */
export type TokenMinter = (
  installationId: number,
  repoFullName: string,
  signal: AbortSignal,
) => Promise<string>;

/** Tarball .tar.gz del snapshot. */
export type SnapshotFetcher = (
  source: RunnerOrgRepo['source'],
  ctx: { signal: AbortSignal; mintToken: TokenMinter },
) => Promise<Buffer>;

/** Ganchos inyectables (solo tests): por defecto, GitHub de verdad. */
export interface OrgRunHooks {
  mintToken?: TokenMinter;
  fetchSnapshot?: SnapshotFetcher;
}

/** Credenciales de la App desde el entorno (o null si no están). */
export function appCredentials(env: RunnerEnv): GithubAppCredentials | null {
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) return null;
  return { appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY };
}

/** Minter por defecto: firma con la llave de la App del entorno. */
export function defaultTokenMinter(env: RunnerEnv): TokenMinter {
  return async (installationId, repoFullName, signal) => {
    const creds = appCredentials(env);
    if (!creds) throw new GithubAppError('credentials_missing');
    return mintInstallationToken(creds, installationId, repoFullName, { signal });
  };
}

export const defaultSnapshotFetcher: SnapshotFetcher = async (source, ctx) => {
  const token = await ctx.mintToken(source.installationId, source.repoFullName, ctx.signal);
  return downloadRepoTarball(
    token,
    source.repoFullName,
    source.commitSha,
    ORG_REPO_MAX_ARCHIVE_BYTES,
    {
      signal: ctx.signal,
    },
  );
};

/**
 * Envuelve un minter para que cada token emitido entre al redactor de la corrida (además del
 * patrón ghs_ genérico): ningún log puede repetirlo.
 */
function trackingMinter(inner: TokenMinter, onToken: (token: string) => void): TokenMinter {
  return async (id, repo, signal) => {
    const token = await inner(id, repo, signal);
    onToken(token);
    return token;
  };
}

/** Directorio de `workdir` dentro del workspace: debe existir y ser un directorio real. */
async function resolveWorkdir(workspace: string, workdir: string | undefined): Promise<string> {
  if (!workdir) return workspace;
  const target = resolveInside(workspace, workdir);
  const info = await lstat(target).catch(() => null);
  if (!info?.isDirectory()) throw new RunFailure('install_failed', 'workdir not found in the repo');
  if (!isInside(await realpath(workspace), await realpath(target))) throw new UnsafePathError();
  return target;
}

/**
 * Reto propio nivel 2: restaura `hidden_tests` desde el tarball del commit fijado de la empresa
 * (el de la validación o, al calificar, uno nuevo con la instalación de la empresa) y deja el
 * punto de montaje vacío en el workspace: lo que haya ahí (del candidato) se descarta.
 */
async function restoreOwnTests(opts: {
  tarball: Buffer | null;
  fetch: () => Promise<Buffer>;
  workspace: string;
  tmp: string;
  dir: string;
  command: string;
  commitSha: string;
  redact: Redactor;
  log: LogSink;
  checkAborted: () => void;
}): Promise<OwnTestsPlan> {
  try {
    const tarball = opts.tarball ?? (await opts.fetch());
    const restored = await restoreHiddenTests(
      tarball,
      opts.dir,
      path.join(opts.tmp, 'own'),
      { maxExtractedBytes: ORG_REPO_MAX_EXTRACTED_BYTES, maxFiles: ORG_REPO_MAX_FILES },
      opts.commitSha,
    );
    await prepareMountPoint(opts.workspace, opts.dir);
    opts.log.append(
      `hidden tests: ${String(restored.files)} file(s) from "${opts.dir}" at the pinned commit (company tests)`,
    );
    return {
      hostDir: restored.hostDir,
      dir: opts.dir,
      command: opts.command,
      reportDir: path.join(opts.tmp, 'report'),
      redact: opts.redact,
    };
  } catch (err) {
    opts.checkAborted();
    if (err instanceof RunFailure) throw err;
    if (err instanceof UnsafePathError)
      throw new RunFailure('internal', 'hidden tests: unsafe path');
    if (
      err instanceof DownloadError ||
      err instanceof GithubAppError ||
      err instanceof ArchiveError
    ) {
      throw new RunFailure('internal', `hidden tests: ${err.message}`);
    }
    throw err;
  }
}

export async function executeOrgRepoRun(
  req: RunnerRequest,
  env: RunnerEnv,
  processEnv: NodeJS.ProcessEnv,
  options: RunOptions,
): Promise<RunnerResult> {
  const started = Date.now();
  const progress = options.progress ?? (() => undefined);
  const secrets = new Set<string | undefined>([
    env.HIDDEN_TESTS_KEY,
    env.RUNNER_SHARED_SECRET,
    env.GITHUB_TOKEN,
    env.GITHUB_APP_PRIVATE_KEY,
  ]);
  let redactImpl = createRedactor([...secrets]);
  const redact: Redactor = (text) => redactImpl(text);
  const addSecrets = (values: readonly string[]): void => {
    for (const v of values) secrets.add(v);
    redactImpl = createRedactor([...secrets]);
  };
  const log = new LogSink();
  const controller = new AbortController();
  const maxMs = (options.maxSeconds ?? RUNNER_MAX_SECONDS) * 1000;
  const overall = setTimeout(() => {
    controller.abort();
  }, maxMs);
  const signal = controller.signal;
  const deadline = started + maxMs - VARIANT_RESERVE_MS;
  const docker = new Docker({
    bin: env.RUNNER_DOCKER_BIN ?? 'docker',
    env: childEnv(processEnv),
    signal,
  });
  const mintToken = trackingMinter(options.org?.mintToken ?? defaultTokenMinter(env), (t) => {
    addSecrets([t]);
  });
  const fetchSnapshot = options.org?.fetchSnapshot ?? defaultSnapshotFetcher;

  const suffix = `${req.runId.slice(0, 8)}-${randomBytes(3).toString('hex')}`;
  const names = {
    install: `hm-${suffix}-install`,
    perms: `hm-${suffix}-perms`,
    audit: `hm-${suffix}-audit`,
    app: `hm-${suffix}-app`,
    health: `hm-${suffix}-health`,
    tests: `hm-${suffix}-tests`,
  };
  const containers = new Set<string>(Object.values(names));
  const network = `hm-${suffix}-net`;
  const state = { networkCreated: false };
  const tmp = await mkdtemp(path.join(tmpdir(), 'hm-org-'));

  const step = (name: string): void => {
    progress(`[runner] ${name} (+${String(Math.round((Date.now() - started) / 1000))}s)`);
    log.section(name);
  };
  const checkAborted = (): void => {
    if (signal.aborted) throw new RunFailure('timeout', 'run exceeded the time limit');
  };

  let tests: TestCaseResult[] = [];
  let failure: { code: ErrorCode; message: string } | null = null;
  const grading = req.purpose === 'GRADE';
  const signals: StaticSignals = {};
  let configCheck: ConfigCheck | null = null;

  try {
    let plan;
    try {
      plan = checkOrgRepoPlan(req);
    } catch (err) {
      if (err instanceof OrgRepoPlanError) throw new RunFailure('internal', err.message);
      throw err;
    }
    const { config, runtime, orgRepo } = plan;
    const workspace = path.join(tmp, 'workspace');
    const home = path.join(tmp, 'home');
    const hidden = path.join(tmp, 'hidden');
    await mkdir(hidden, { mode: 0o755 });
    await mkdir(home, { mode: 0o755 });
    log.append(
      `org repo: ${orgRepo.source.repoFullName}@${orgRepo.source.commitSha.slice(0, 12)} (${runtime})`,
    );

    // Reto propio nivel 2: tarball de la empresa (para restaurar sus tests ocultos en el sandbox).
    let snapshotTarball: Buffer | null = null;
    step('workspace');
    try {
      if (req.workspace.kind === 'bundle') {
        // Primero el paquete (pequeño): si sus rutas no valen, no se descarga el snapshot.
        const bundle = await downloadCapped(req.workspace.url, {
          maxBytes: GENERATED_BUNDLE_MAX_BYTES,
          timeoutMs: DOWNLOAD_TIMEOUT_MS,
          signal,
        });
        const writes = checkReferenceWrites(decodeBundle(bundle));
        const tarball = await fetchSnapshot(orgRepo.source, { signal, mintToken });
        snapshotTarball = tarball;
        const extracted = await extractRepoTarball(
          tarball,
          workspace,
          { maxExtractedBytes: ORG_REPO_MAX_EXTRACTED_BYTES, maxFiles: ORG_REPO_MAX_FILES },
          orgRepo.source.commitSha,
        );
        await writeFilesInside(workspace, writes);
        log.append(
          `workspace: snapshot ${String(extracted.files)} file(s)` +
            (extracted.skippedLinks > 0
              ? `, ${String(extracted.skippedLinks)} link(s) skipped`
              : '') +
            ` + ${String(writes.length)} file(s) from the bundle`,
        );
      } else {
        const ws = req.workspace;
        // Repo del candidato: en la organización de la empresa (instalación de la petición) o en
        // la de retos (GITHUB_TOKEN del workflow).
        const token =
          ws.installationId !== undefined && !options.gitRemote
            ? await mintToken(ws.installationId, ws.fullName, signal)
            : env.GITHUB_TOKEN;
        const ctx: PrepareContext = {
          runnerHome: options.runnerHome,
          githubToken: token,
          env: childEnv(processEnv),
          signal,
          log: (l) => {
            log.append(l);
          },
          gitRemote: options.gitRemote,
          history: {
            baseSha: req.baseSha,
            onHistory: async (dir) => {
              signals.commits = await collectCommits(dir, {
                sha: ws.sha,
                baseSha: req.baseSha,
                env: gitEnv(childEnv(processEnv), undefined),
                signal,
                redact,
              }).catch(() => ({ status: 'error' as const, total: 0, items: [] }));
            },
          },
        };
        await prepareWorkspace(req, workspace, ctx);
      }
    } catch (err) {
      checkAborted();
      if (err instanceof UnsafePathError)
        throw new RunFailure('internal', 'workspace: unsafe path');
      if (
        err instanceof WorkspaceError ||
        err instanceof DownloadError ||
        err instanceof GithubAppError ||
        err instanceof ArchiveError
      ) {
        throw new RunFailure('internal', `workspace: ${err.message}`);
      }
      throw new RunFailure('internal', 'workspace: invalid bundle');
    }

    step('config');
    configCheck = await checkRepoConfig(workspace, config);
    log.append(describeConfigCheck(configCheck));
    if (configCheck.status !== 'match') progress(`[runner] ${describeConfigCheck(configCheck)}`);
    const appDir = await resolveWorkdir(workspace, config.workdir);

    if (grading) {
      step('secrets');
      try {
        const scan = await scanSecrets(workspace);
        signals.secrets = scan.signal;
        addSecrets(scan.values);
      } catch {
        signals.secrets = { status: 'error', total: 0, hits: [] };
      }
      log.append(
        describeSignals({ commits: signals.commits, secrets: signals.secrets }).join('\n'),
      );
    }

    step('hidden tests');
    let ownTests: OwnTestsPlan | undefined;
    if (config.hidden_tests !== undefined && config.test !== undefined) {
      ownTests = await restoreOwnTests({
        tarball: snapshotTarball,
        fetch: () => fetchSnapshot(orgRepo.source, { signal, mintToken }),
        workspace,
        tmp,
        dir: config.hidden_tests,
        command: config.test,
        commitSha: orgRepo.source.commitSha,
        redact,
        log,
        checkAborted,
      });
    } else {
      await loadHiddenTests(req, env, hidden, signal, checkAborted, log);
    }

    step('images');
    const runtimeImage = RUNTIME_IMAGES[runtime];
    const image = await docker.ensureImage(
      runtimeImage.repository,
      path.join(options.runnerHome, 'docker', runtimeImage.contextDir),
    );
    const testsImage = await docker.ensureImage(
      ORG_REPO_STRATEGY.tests.imageRepository,
      path.join(options.runnerHome, 'docker', ORG_REPO_STRATEGY.tests.contextDir),
    );
    const nodeSignals = grading && SIGNALS_BY_RUNTIME[runtime].eslint === 'run';
    const signalsImage = nodeSignals
      ? await docker.ensureImage(
          'hiremind-runner-signals',
          path.join(options.runnerHome, 'docker', 'signals'),
        )
      : null;
    log.append(image.log + testsImage.log + (signalsImage?.log ?? ''));
    checkAborted();

    const steps: OrgStepContext = {
      workspace,
      home,
      image: image.tag,
      hostUser: hostUser(),
      workdir: config.workdir ?? '',
    };
    // Paso de Node (npm audit, tsc, ESLint, tests propios) sobre el directorio de la app.
    const nodeSteps: StepContext = {
      workspace: appDir,
      appImage: image.tag,
      hostUser: steps.hostUser,
    };
    const life: OrgLifecycleContext = {
      docker,
      steps,
      config,
      strategy: ORG_REPO_STRATEGY,
      testsImage: testsImage.tag,
      testsDir: hidden,
      outDir: path.join(tmp, 'out', 'reference'),
      network,
      names,
      log,
      checkAborted,
      parseReport: (raw) => ORG_REPO_STRATEGY.parseReport(raw, redact),
      ...(ownTests === undefined ? {} : { ownTests }),
    };

    step('install');
    const audit = async (): Promise<void> => {
      if (!grading) return;
      if (SIGNALS_BY_RUNTIME[runtime].npmAudit !== 'run') return;
      const hasLock = await access(path.join(appDir, 'package-lock.json')).then(
        () => true,
        () => false,
      );
      if (!hasLock) {
        signals.npmAudit = { status: 'skipped', critical: 0, high: 0, moderate: 0, low: 0 };
        return;
      }
      try {
        const res = await docker.exec(
          auditArgs(nodeSteps, names.audit),
          AUDIT_TIMEOUT_MS,
          8 * 1024 * 1024,
        );
        signals.npmAudit = res.timedOut ? auditError() : parseAuditOutput(res.stdout);
      } catch {
        signals.npmAudit = auditError();
      }
    };
    const installMs = Math.min(
      options.installTimeoutMs ?? ORG_REPO_INSTALL_TIMEOUT_SECONDS * 1000,
      ORG_REPO_INSTALL_TIMEOUT_SECONDS * 1000,
    );
    const [installResult] = await Promise.allSettled([orgInstall(life, installMs), audit()]);
    if (signals.npmAudit) log.append(describeSignals({ npmAudit: signals.npmAudit }).join('\n'));
    if (installResult.status === 'rejected') throw installResult.reason;

    // En GRADE un fallo de arranque o de tests no impide las señales estáticas: se guarda y relanza.
    let referenceError: Error | null = null;
    try {
      step('start');
      tests = await orgStartAndTest(
        life,
        {
          startMs: Math.min(
            options.healthTimeoutMs ?? ORG_REPO_START_TIMEOUT_SECONDS * 1000,
            ORG_REPO_START_TIMEOUT_SECONDS * 1000,
          ),
          testsMs:
            options.testsTimeoutMs ??
            (ownTests === undefined
              ? ORG_REPO_STRATEGY.tests.timeoutMs
              : OWN_TESTS_TIMEOUT_SECONDS * 1000),
        },
        {
          onNetworkCreated: () => {
            state.networkCreated = true;
          },
          onStarted: () => {
            step('tests');
          },
        },
      );
      const passed = tests.filter((t) => t.status === 'passed').length;
      log.section('summary');
      log.append(
        `${String(passed)}/${String(tests.length)} ${ownTests === undefined ? 'hidden' : 'company'} tests passed`,
      );
    } catch (err) {
      if (!grading || signal.aborted) throw err;
      referenceError = err instanceof Error ? err : new Error(String(err));
    }

    if (grading) {
      Object.assign(signals, notApplicableSignals(runtime));
      if (signalsImage) {
        step('static analysis');
        const found = await runStaticAnalysis({
          docker,
          steps: nodeSteps,
          signalsImage: signalsImage.tag,
          outRoot: path.join(tmp, 'out', 'static'),
          name: (s) => {
            const n = `hm-${suffix}-${s}`;
            containers.add(n);
            return n;
          },
          deadline,
          redact,
          log: (l) => {
            log.append(l);
          },
        });
        Object.assign(signals, found);
        checkAborted();
      } else {
        log.append(
          `static analysis: not applicable for ${runtime} (typescript, eslint, candidate tests, npm audit skipped)`,
        );
      }
    }
    if (referenceError) throw referenceError;
  } catch (err) {
    if (signal.aborted) failure = { code: 'timeout', message: 'run exceeded the time limit' };
    else failure = { code: errorCodeOf(err), message: (err as Error).message };
    log.section('error');
    log.append(`${failure.code}: ${failure.message}`);
    progress(`[runner] error: ${failure.code}`);
  } finally {
    clearTimeout(overall);
    await docker.removeContainers([...containers]);
    if (state.networkCreated) await docker.removeNetwork(network);
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }

  let staticSignals: StaticSignals | undefined;
  if (grading && Object.keys(signals).length > 0) {
    const { signals: valid, dropped } = finalizeSignals(signals);
    staticSignals = valid;
    log.section('static signals');
    log.append(describeSignals(valid).join('\n'));
    if (dropped.length > 0) log.append(`dropped invalid section(s): ${dropped.join(', ')}`);
  }

  // El contrato no tiene sección para la relectura de hiremind.yml: queda al final de la cola del
  // log (la instalación puede ser muy verbosa y empujar fuera la línea del paso `config`).
  if (configCheck) {
    log.section('config');
    log.append(describeConfigCheck(configCheck));
  }

  const result: RunnerResult = {
    runId: req.runId,
    outcome: failure ? 'error' : 'completed',
    tests: failure ? [] : tests,
    durationMs: Date.now() - started,
    logTail: buildLogTail(log.toString(), redact),
  };
  if (failure) result.errorCode = failure.code;
  if (staticSignals) result.staticSignals = staticSignals;
  return result;
}
