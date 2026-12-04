import { chmod, lstat, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { StaticSignals } from '@hiremind/shared';
import type { Docker } from './docker.js';
import type { Redactor } from './redact.js';
import {
  CANDIDATE_COVERAGE_DIR,
  CANDIDATE_REPORT,
  candidateTestCommand,
  candidateTestsError,
  detectTestRunner,
  eslintError,
  parseCandidateTests,
  parseEslintReport,
  parseTscOutputs,
  pickTsconfigs,
  type CandidateTestsSignal,
  type CoverageProvider,
  type EslintSignal,
  type TypescriptSignal,
} from './signals.js';
import { SIGNALS_OUT_MOUNT, staticStepArgs, type StepContext } from './steps.js';

/**
 * Señales estáticas de GRADE que necesitan ejecutar herramientas (API y FULLSTACK): tsc, ESLint y
 * los tests propios del candidato. Todo corre en contenedores sin red, con el workspace en solo
 * lectura, usuario sin privilegios y los límites de siempre; nada del candidato corre en el host.
 * Una herramienta que falla deja su sección en `error`; nunca tumba la corrida.
 *
 *   [tsc por proyecto -> ESLint]  en paralelo con  [tests del candidato]
 */

export const TSC_TIMEOUT_MS = 90_000;
export const ESLINT_TIMEOUT_MS = 90_000;
export const CANDIDATE_TESTS_TIMEOUT_MS = 2 * 60_000;
/** Con menos presupuesto que esto un paso no arranca (queda `error`). */
export const STATIC_MIN_BUDGET_MS = 10_000;
const TOOL_OUTPUT_MAX_BYTES = 4 * 1024 * 1024;
const PACKAGE_JSON_MAX_BYTES = 256 * 1024;
/** tsc del toolchain fijo (docker/signals) si el repo no instaló typescript. */
const TOOLCHAIN_TSC = '/toolchain/node_modules/typescript/bin/tsc';
const REPO_TSC = 'node_modules/typescript/bin/tsc';

export interface StaticContext {
  docker: Docker;
  /** Workspace ya instalado (node_modules) y la imagen de la app. */
  steps: StepContext;
  signalsImage: string;
  /** Carpeta temporal de la corrida (salidas de cada herramienta). */
  outRoot: string;
  /** Nombre de contenedor registrado para la limpieza final. */
  name: (suffix: string) => string;
  /** Ningún paso pasa de aquí (plazo común menos la reserva del callback). */
  deadline: number;
  redact: Redactor;
  log: (line: string) => void;
}

async function isFile(p: string): Promise<boolean> {
  const info = await lstat(p).catch(() => null);
  return !!info?.isFile();
}

async function outDir(ctx: StaticContext, name: string): Promise<string> {
  const dir = path.join(ctx.outRoot, name);
  await mkdir(dir, { recursive: true });
  // El contenedor (usuario sin privilegios) escribe aquí.
  await chmod(dir, 0o777);
  return dir;
}

function budget(ctx: StaticContext, max: number): number | null {
  const left = ctx.deadline - Date.now();
  return left < STATIC_MIN_BUDGET_MS ? null : Math.min(max, left);
}

async function readCapped(file: string, max: number): Promise<string | null> {
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile() || info.size > max) return null;
  return readFile(file, 'utf8');
}

export async function typescriptSignal(ctx: StaticContext): Promise<TypescriptSignal> {
  const projects = pickTsconfigs(await readdir(ctx.steps.workspace));
  if (projects.length === 0) return { status: 'skipped', errors: 0, diagnostics: [] };
  // El tsc del propio repo (su versión, p. ej. TypeScript 7) si lo instaló; si no, el fijo.
  const own = await isFile(path.join(ctx.steps.workspace, REPO_TSC));
  const image = own ? ctx.steps.appImage : ctx.signalsImage;
  const tsc = own ? REPO_TSC : TOOLCHAIN_TSC;
  const runs: { stdout: string; code: number | null; timedOut: boolean }[] = [];
  for (const [i, project] of projects.entries()) {
    const ms = budget(ctx, TSC_TIMEOUT_MS);
    if (ms === null) return { status: 'error', errors: 0, diagnostics: [] };
    const res = await ctx.docker.exec(
      staticStepArgs(ctx.steps, {
        name: ctx.name(`tsc${i}`),
        image,
        command: ['node', tsc, '--noEmit', '-p', project, '--pretty', 'false'],
      }),
      ms,
      TOOL_OUTPUT_MAX_BYTES,
    );
    runs.push({ stdout: res.stdout, code: res.code, timedOut: res.timedOut });
    if (res.code !== 0 && res.stdout.trim() === '') ctx.log(res.stderr.slice(-1000));
  }
  const signal = parseTscOutputs(runs, ctx.redact);
  ctx.log(`tsc (${own ? 'repo' : 'toolchain'}): ${projects.join(', ')}`);
  return signal;
}

export async function eslintSignal(ctx: StaticContext): Promise<EslintSignal> {
  const ms = budget(ctx, ESLINT_TIMEOUT_MS);
  if (ms === null) return eslintError();
  const out = await outDir(ctx, 'eslint');
  const res = await ctx.docker.exec(
    // CMD de la imagen: /toolchain/lint.mjs (escribe /out/eslint.json).
    staticStepArgs(ctx.steps, {
      name: ctx.name('eslint'),
      image: ctx.signalsImage,
      outDir: out,
      command: [],
    }),
    ms,
  );
  ctx.log(res.stderr.slice(-1000));
  const raw = await readCapped(path.join(out, 'eslint.json'), TOOL_OUTPUT_MAX_BYTES);
  if (res.timedOut || raw === null) return eslintError();
  return parseEslintReport(raw, ctx.redact);
}

async function coverageProvider(workspace: string): Promise<CoverageProvider> {
  const nm = path.join(workspace, 'node_modules', '@vitest');
  if (await isFile(path.join(nm, 'coverage-v8', 'package.json'))) return 'v8';
  if (await isFile(path.join(nm, 'coverage-istanbul', 'package.json'))) return 'istanbul';
  return null;
}

export async function candidateTestsSignal(ctx: StaticContext): Promise<CandidateTestsSignal> {
  const pkg = await readCapped(
    path.join(ctx.steps.workspace, 'package.json'),
    PACKAGE_JSON_MAX_BYTES,
  );
  const runner = pkg === null ? null : detectTestRunner(pkg);
  if (!runner) {
    ctx.log('candidate tests: no vitest/jest test script');
    return candidateTestsError('skipped');
  }
  const ms = budget(ctx, CANDIDATE_TESTS_TIMEOUT_MS);
  if (ms === null) return candidateTestsError();
  const coverage = runner === 'vitest' ? await coverageProvider(ctx.steps.workspace) : 'v8';
  const out = await outDir(ctx, 'candidate-tests');
  const res = await ctx.docker.exec(
    staticStepArgs(ctx.steps, {
      name: ctx.name('ctests'),
      image: ctx.steps.appImage,
      outDir: out,
      command: candidateTestCommand(runner, coverage, SIGNALS_OUT_MOUNT),
    }),
    ms,
  );
  if (res.timedOut) {
    ctx.log('candidate tests: timed out');
    return candidateTestsError();
  }
  const report = await readCapped(path.join(out, CANDIDATE_REPORT), TOOL_OUTPUT_MAX_BYTES);
  const summary = await readCapped(
    path.join(out, CANDIDATE_COVERAGE_DIR, 'coverage-summary.json'),
    TOOL_OUTPUT_MAX_BYTES,
  );
  const signal = parseCandidateTests(report, summary);
  // La salida de sus tests solo va al log si no hubo reporte (para entender el fallo).
  if (signal.status === 'error') ctx.log((res.stdout + res.stderr).slice(-1500));
  return signal;
}

/** tsc + ESLint en serie, en paralelo con los tests del candidato. */
export async function runStaticAnalysis(
  ctx: StaticContext,
): Promise<Pick<StaticSignals, 'typescript' | 'eslint' | 'candidateTests'>> {
  const guard = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  };
  const [lint, candidateTests] = await Promise.all([
    (async () => {
      const typescript = await guard(() => typescriptSignal(ctx), {
        status: 'error' as const,
        errors: 0,
        diagnostics: [],
      });
      const eslint = await guard(() => eslintSignal(ctx), eslintError());
      return { typescript, eslint };
    })(),
    guard(() => candidateTestsSignal(ctx), candidateTestsError()),
  ]);
  return { ...lint, candidateTests };
}
