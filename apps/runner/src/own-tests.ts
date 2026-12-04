import { lstat, mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  OWN_TESTS_REPORT_ENV,
  OWN_TESTS_REPORT_MAX_BYTES,
  OWN_TESTS_REPORT_MAX_FILES,
  type TestCaseResult,
} from '@hiremind/shared';
import { sandboxFlags } from './docker.js';
import { ARCHIVE_SEGMENT, isInside, resolveInside, UnsafePathError } from './fs-safe.js';
import { mergeJunitCases, parseJunitXml } from './junit-report.js';
import {
  containerWorkdir,
  ORG_HOME_MOUNT,
  ORG_INSTALL_PIDS_LIMIT,
  ORG_WORKSPACE_MOUNT,
  type OrgStepContext,
} from './org-steps.js';
import type { Redactor } from './redact.js';
import { TestsUnreadableError } from './report.js';
import { RunFailure } from './run-common.js';
import { extractRepoTarball, type ArchiveLimits } from './tarball.js';

/**
 * Reto propio · nivel 2 (F4.6): tests ocultos de la empresa (`hidden_tests` + `test` en
 * hiremind.yml).
 *
 * - Los tests salen SIEMPRE del tarball del commit fijado de la empresa (nunca del workspace: en
 *   GRADE el workspace es el repo del candidato, que no los tiene y podría plantar otros).
 * - En el workspace la carpeta se borra y se deja un punto de montaje vacío y real (sin symlinks
 *   en ningún ancestro), antes de instalar y otra vez justo antes de los tests: `install` nunca ve
 *   los tests y no puede redirigir el montaje.
 * - `test` corre en el contenedor del runtime, en la red interna (sin internet) junto a la app,
 *   con los tests montados en solo lectura en `/app/<hidden_tests>` y un directorio de reporte en
 *   `$HIREMIND_REPORT_DIR`. El código de salida no importa (fallar tests es normal): manda el
 *   reporte JUnit XML.
 */

export const OWN_REPORT_MOUNT = '/hiremind-report';
const OPTS = { segment: ARCHIVE_SEGMENT, maxLength: 1024 };

/** ¿`rel` (ruta del repo) está en `dir` o es `dir`? Comparación exacta, como el montaje. */
export function inHiddenDir(rel: string, dir: string): boolean {
  return rel === dir || rel.startsWith(`${dir}/`);
}

/**
 * Extrae SOLO `dir` del tarball de la empresa en `dest` (todo el tarball se valida igual) y
 * devuelve la ruta en el host. Falla si la carpeta no existe o no tiene archivos.
 */
export async function restoreHiddenTests(
  tarball: Buffer,
  dir: string,
  dest: string,
  limits: ArchiveLimits,
  commitSha: string,
): Promise<{ hostDir: string; files: number }> {
  const result = await extractRepoTarball(tarball, dest, limits, commitSha, {
    include: (rel) => inHiddenDir(rel, dir),
  });
  const hostDir = resolveInside(dest, dir, OPTS);
  const info = await lstat(hostDir).catch(() => null);
  if (!info?.isDirectory() || result.files === 0) {
    throw new RunFailure('internal', `hidden tests: "${dir}" has no files at the pinned commit`);
  }
  return { hostDir, files: result.files };
}

/**
 * Deja `<workspace>/<dir>` como un directorio vacío y real. Recorre cada ancestro: si es un
 * symlink o un archivo lo quita (rm sobre un symlink borra el enlace, nunca su destino) y crea el
 * directorio. Al final comprueba con realpath que el punto de montaje sigue dentro del workspace.
 */
export async function prepareMountPoint(workspace: string, dir: string): Promise<string> {
  const target = resolveInside(workspace, dir, OPTS);
  const segments = dir.split('/');
  let current = path.resolve(workspace);
  for (const [i, segment] of segments.entries()) {
    current = path.join(current, segment);
    const last = i === segments.length - 1;
    const info = await lstat(current).catch(() => null);
    if (info !== null && (last || !info.isDirectory() || info.isSymbolicLink())) {
      await rm(current, { recursive: true, force: true });
    }
    await mkdir(current, { recursive: false, mode: 0o755 }).catch((err: unknown) => {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    });
  }
  const real = await realpath(target);
  if (!isInside(await realpath(workspace), real) || real === (await realpath(workspace))) {
    throw new UnsafePathError();
  }
  const check = await lstat(target);
  if (!check.isDirectory() || check.isSymbolicLink()) throw new UnsafePathError();
  return target;
}

export interface OwnTestsPlan {
  /** Carpeta de tests restaurada en el host (se monta en solo lectura). */
  hostDir: string;
  /** `hidden_tests` de hiremind.yml (ruta del repo). */
  dir: string;
  /** `test` de hiremind.yml (un solo elemento de argv tras `sh -c`). */
  command: string;
  /** Directorio de reportes en el host (vacío al empezar). */
  reportDir: string;
  redact: Redactor;
}

/**
 * `test` de hiremind.yml: red interna (alcanza la app en CHALLENGE_BASE_URL, sin internet),
 * workspace y HOME con escritura (cachés y compilación de tests: target/, __pycache__), los tests
 * de la empresa en solo lectura encima de su carpeta y el reporte en OWN_REPORT_MOUNT.
 */
export function ownTestsArgs(
  ctx: OrgStepContext,
  opts: { name: string; network: string; plan: OwnTestsPlan; baseUrl: string },
): string[] {
  return [
    'run',
    '--rm',
    '--name',
    opts.name,
    '--network',
    opts.network,
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=1g',
    '--user',
    ctx.hostUser,
    ...sandboxFlags({ pidsLimit: ORG_INSTALL_PIDS_LIMIT }),
    '-v',
    `${ctx.workspace}:${ORG_WORKSPACE_MOUNT}`,
    '-v',
    `${ctx.home}:${ORG_HOME_MOUNT}`,
    '-v',
    `${opts.plan.hostDir}:${ORG_WORKSPACE_MOUNT}/${opts.plan.dir}:ro`,
    '-v',
    `${opts.plan.reportDir}:${OWN_REPORT_MOUNT}`,
    '-w',
    containerWorkdir(ctx.workdir),
    '-e',
    `HOME=${ORG_HOME_MOUNT}`,
    '-e',
    'npm_config_cache=/tmp/.npm',
    '-e',
    'PIP_CACHE_DIR=/tmp/.pip-cache',
    '-e',
    'CI=1',
    '-e',
    `CHALLENGE_BASE_URL=${opts.baseUrl}`,
    '-e',
    `${OWN_TESTS_REPORT_ENV}=${OWN_REPORT_MOUNT}`,
    ctx.image,
    'sh',
    '-c',
    opts.plan.command,
  ];
}

/**
 * Lee los `*.xml` del directorio de reportes (solo el primer nivel, solo archivos regulares, sin
 * seguir symlinks, con topes de cantidad y bytes) y los une. Sin ningún XML -> tests_unreadable.
 */
export async function readJunitReports(
  reportDir: string,
  redact: Redactor,
): Promise<TestCaseResult[]> {
  const entries = await readdir(reportDir).catch(() => [] as string[]);
  const xml = entries.filter((e) => e.toLowerCase().endsWith('.xml')).sort();
  if (xml.length === 0) {
    throw new RunFailure(
      'tests_unreadable',
      `the test command did not write a JUnit XML report to $${OWN_TESTS_REPORT_ENV}`,
    );
  }
  if (xml.length > OWN_TESTS_REPORT_MAX_FILES) {
    throw new RunFailure('tests_unreadable', 'too many report files');
  }
  let total = 0;
  const groups: TestCaseResult[][] = [];
  for (const name of xml) {
    const file = path.join(reportDir, name);
    const info = await lstat(file);
    if (!info.isFile()) throw new RunFailure('tests_unreadable', `report ${name} is not a file`);
    total += info.size;
    if (total > OWN_TESTS_REPORT_MAX_BYTES) {
      throw new RunFailure('tests_unreadable', 'the JUnit reports are too large');
    }
    try {
      groups.push(parseJunitXml(await readFile(file, 'utf8'), redact));
    } catch (err) {
      if (err instanceof TestsUnreadableError) {
        throw new RunFailure('tests_unreadable', `report ${name}: ${err.message}`);
      }
      throw err;
    }
  }
  return mergeJunitCases(groups);
}
