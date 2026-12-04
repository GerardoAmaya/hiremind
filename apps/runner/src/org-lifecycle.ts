import { chmod, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { HiremindConfig, TestCaseResult } from '@hiremind/shared';
import type { Docker } from './docker.js';
import {
  healthProbeArgs,
  orgAppArgs,
  orgBaseUrl,
  orgInstallArgs,
  orgPermissionsArgs,
  type OrgStepContext,
} from './org-steps.js';
import {
  ownTestsArgs,
  prepareMountPoint,
  readJunitReports,
  type OwnTestsPlan,
} from './own-tests.js';
import { appendAppLogs, RunFailure, type LogSink } from './run-common.js';
import { testsArgs } from './steps.js';
import type { TemplateStrategy } from './strategy.js';

/**
 * F4.6 · Ciclo de vida de un repo de empresa en el sandbox, sea cual sea el runtime:
 *
 *   install (con red, tope ORG_REPO_INSTALL_TIMEOUT_SECONDS) -> permisos (sin red)
 *   -> start (red interna sin internet) -> health en `port` (tope ORG_REPO_START_TIMEOUT_SECONDS)
 *   -> tests ocultos (imagen de tests de la plantilla API) contra http://challenge-app:<port>
 *
 * Solo habla con Docker por `exec` (inyectable): los tests unitarios lo prueban con un Docker
 * falso (timeouts, health que nunca responde, install que falla). Lanza RunFailure con el código
 * del contrato (install_failed, start_failed, timeout, tests_unreadable).
 */

export type DockerExec = Pick<Docker, 'exec'>;

export interface OrgLifecycleNames {
  install: string;
  perms: string;
  app: string;
  health: string;
  tests: string;
}

export interface OrgLifecycleContext {
  docker: DockerExec;
  steps: OrgStepContext;
  config: HiremindConfig;
  strategy: TemplateStrategy;
  testsImage: string;
  /** Tests ocultos (montados en solo lectura). */
  testsDir: string;
  outDir: string;
  network: string;
  names: OrgLifecycleNames;
  log: LogSink;
  checkAborted: () => void;
  parseReport: (raw: string) => TestCaseResult[];
  /** Reto propio nivel 2: `test` de la empresa en vez de la imagen de tests de la plantilla. */
  ownTests?: OwnTestsPlan;
}

export interface OrgTimeouts {
  installMs: number;
  startMs: number;
  testsMs: number;
}

/** `install` de hiremind.yml. Devuelve sin error o lanza install_failed. */
export async function orgInstall(ctx: OrgLifecycleContext, installMs: number): Promise<void> {
  const res = await ctx.docker.exec(
    orgInstallArgs(ctx.steps, ctx.names.install, ctx.config.install),
    installMs,
  );
  ctx.log.append(res.stdout + res.stderr);
  ctx.checkAborted();
  if (res.timedOut) {
    throw new RunFailure(
      'install_failed',
      `install timed out after ${String(Math.round(installMs / 1000))}s`,
    );
  }
  if (res.code !== 0) throw new RunFailure('install_failed', `install exited ${String(res.code)}`);
  // Sin red: deja todo legible para el usuario fijo de la app. Si falla, el arranque lo dirá.
  const perms = await ctx.docker.exec(orgPermissionsArgs(ctx.steps, ctx.names.perms), 60_000);
  if (perms.code !== 0) ctx.log.append(`permissions: exited ${String(perms.code)}`);
  ctx.checkAborted();
}

/**
 * Red interna -> app -> health -> tests. `onNetworkCreated` permite a quien llama limpiar la red
 * aunque algo falle después.
 */
export async function orgStartAndTest(
  ctx: OrgLifecycleContext,
  timeouts: Pick<OrgTimeouts, 'startMs' | 'testsMs'>,
  hooks: { onNetworkCreated: () => void; onStarted?: () => void },
): Promise<TestCaseResult[]> {
  const { docker, log, checkAborted, config } = ctx;
  const net = await docker.exec(['network', 'create', '--internal', ctx.network], 30_000);
  if (net.code !== 0) throw new Error(`network_create_failed: ${net.stderr}`);
  hooks.onNetworkCreated();

  const app = await docker.exec(orgAppArgs(ctx.steps, ctx.names.app, ctx.network, config), 60_000);
  checkAborted();
  if (app.code !== 0) throw new RunFailure('start_failed', `app container: ${app.stderr.trim()}`);

  const url = `${orgBaseUrl(config.port)}${config.health}`;
  const health = await docker.exec(
    healthProbeArgs({
      name: ctx.names.health,
      network: ctx.network,
      image: ctx.testsImage,
      url,
      timeoutMs: timeouts.startMs,
    }),
    timeouts.startMs + 30_000,
  );
  checkAborted();
  if (health.code !== 0) {
    await appendAppLogs(docker, ctx.names.app, log);
    throw new RunFailure(
      'start_failed',
      `GET ${config.health} on port ${String(config.port)} did not answer 2xx within ${String(Math.round(timeouts.startMs / 1000))}s`,
    );
  }
  log.append(`GET ${config.health} -> 2xx`);
  hooks.onStarted?.();

  if (ctx.ownTests !== undefined) return runOwnTests(ctx, ctx.ownTests, timeouts.testsMs);

  await mkdir(ctx.outDir, { recursive: true });
  // El contenedor de tests (usuario sin privilegios) escribe aquí su reporte JSON.
  await chmod(ctx.outDir, 0o777);
  const run = await docker.exec(
    testsArgs(ctx.strategy, {
      name: ctx.names.tests,
      network: ctx.network,
      image: ctx.testsImage,
      hiddenDir: ctx.testsDir,
      outDir: ctx.outDir,
      baseUrl: orgBaseUrl(config.port),
    }),
    timeouts.testsMs,
  );
  log.append(run.stdout + run.stderr);
  await appendAppLogs(docker, ctx.names.app, log);
  checkAborted();
  if (run.timedOut) throw new RunFailure('timeout', 'hidden tests timed out');

  let raw: string;
  try {
    raw = await readFile(path.join(ctx.outDir, ctx.strategy.tests.reportFile), 'utf8');
  } catch {
    throw new RunFailure('tests_unreadable', 'the tests did not write a report');
  }
  return ctx.parseReport(raw);
}

/** Reto propio nivel 2: `test` de hiremind.yml y lectura de sus reportes JUnit. */
async function runOwnTests(
  ctx: OrgLifecycleContext,
  plan: OwnTestsPlan,
  testsMs: number,
): Promise<TestCaseResult[]> {
  const { docker, log, checkAborted, config } = ctx;
  // Otra vez justo antes: `install` (código de la empresa o del candidato) pudo cambiar la carpeta.
  await prepareMountPoint(ctx.steps.workspace, plan.dir);
  await mkdir(plan.reportDir, { recursive: true, mode: 0o755 });
  const run = await docker.exec(
    ownTestsArgs(ctx.steps, {
      name: ctx.names.tests,
      network: ctx.network,
      plan,
      baseUrl: orgBaseUrl(config.port),
    }),
    testsMs,
  );
  log.append(run.stdout + run.stderr);
  log.append(`test exited ${String(run.code)} (failing tests are expected; the report decides)`);
  await appendAppLogs(docker, ctx.names.app, log);
  checkAborted();
  if (run.timedOut) throw new RunFailure('timeout', 'the test command timed out');
  const tests = await readJunitReports(plan.reportDir, plan.redact);
  const tagged = tests.filter((t) => t.storyKey !== null).length;
  log.append(`junit: ${String(tests.length)} test(s), ${String(tagged)} tagged HU-n AC-m`);
  return tests;
}
