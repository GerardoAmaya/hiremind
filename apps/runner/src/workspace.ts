import { access, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { GENERATED_BUNDLE_MAX_BYTES, type RunnerRequest } from '@hiremind/shared';
import { decodeBundle } from '@hiremind/shared/node';
import { downloadCapped } from './download.js';
import { copyTemplate, writeFilesInside } from './fs-safe.js';
import { COMMIT_FETCH_DEPTH } from './commits.js';
import { execArgs } from './process.js';

/**
 * Preparación del workspace del candidato en un directorio temporal nuevo.
 * - bundle: plantilla curada + archivos del paquete (solución de referencia o vacío).
 * - repo: el SHA exacto del repo del candidato, con un fetch superficial autenticado.
 */

export const DOWNLOAD_TIMEOUT_MS = 30_000;
export const GIT_TIMEOUT_MS = 90_000;

export class WorkspaceError extends Error {}

export interface PrepareContext {
  runnerHome: string;
  githubToken?: string | undefined;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  log: (line: string) => void;
  /**
   * Solo GRADE sobre un repo: fetch con historial (COMMIT_FETCH_DEPTH), trae también `baseSha` y
   * llama a `onHistory` con el clon ANTES de borrar `.git` (allí se leen los commits).
   */
  history?: { baseSha?: string | undefined; onHistory: (dir: string) => Promise<void> };
  /**
   * Solo tests de integración: remoto local en vez de github.com (permite el protocolo file y no
   * exige token). Nunca sale de la petición ni de la CLI.
   */
  gitRemote?: ((fullName: string) => string) | undefined;
}

export function templateDir(runnerHome: string, template: RunnerRequest['template']): string {
  return path.join(runnerHome, 'templates', template.toLowerCase());
}

export async function prepareWorkspace(
  req: RunnerRequest,
  dest: string,
  ctx: PrepareContext,
): Promise<void> {
  if (req.workspace.kind === 'bundle') {
    await prepareBundleWorkspace(req.template, req.workspace.url, dest, ctx);
    return;
  }
  await mkdir(dest, { recursive: true, mode: 0o755 });
  await fetchRepoAtSha(req.workspace.fullName, req.workspace.sha, dest, ctx);
}

/** Plantilla curada + archivos de un paquete (solución de referencia, app de referencia QA o vacío). */
export async function prepareBundleWorkspace(
  template: RunnerRequest['template'],
  url: string,
  dest: string,
  ctx: Pick<PrepareContext, 'runnerHome' | 'signal' | 'log'>,
): Promise<void> {
  await mkdir(dest, { recursive: true, mode: 0o755 });
  const src = templateDir(ctx.runnerHome, template);
  try {
    await access(path.join(src, 'package.json'));
  } catch {
    throw new WorkspaceError(`template_not_available: ${template.toLowerCase()}`);
  }
  const data = await downloadCapped(url, {
    maxBytes: GENERATED_BUNDLE_MAX_BYTES,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    signal: ctx.signal,
  });
  const files = decodeBundle(data);
  await copyTemplate(src, dest);
  await writeFilesInside(dest, files);
  ctx.log(`workspace: template ${template.toLowerCase()} + ${files.length} file(s)`);
}

/**
 * Configuración de git por variables de entorno (GIT_CONFIG_*): el token nunca aparece en la
 * línea de comandos ni en .git/config, y no hay hooks, symlinks ni protocolos locales.
 * Sin token (lectura local del historial) no se agrega la cabecera.
 */
export function gitEnv(
  base: NodeJS.ProcessEnv,
  token: string | undefined,
  opts: { allowFileProtocol?: boolean } = {},
): NodeJS.ProcessEnv {
  const entries: [string, string][] = [
    ['core.hooksPath', '/dev/null'],
    ['core.symlinks', 'false'],
    ['core.fsmonitor', 'false'],
    ['protocol.file.allow', opts.allowFileProtocol ? 'always' : 'never'],
    ['advice.detachedHead', 'false'],
  ];
  if (token) {
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    entries.unshift(['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basic}`]);
  }
  const env: NodeJS.ProcessEnv = {
    ...base,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_LFS_SKIP_SMUDGE: '1',
    GIT_CONFIG_COUNT: String(entries.length),
  };
  entries.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

export function repoUrl(fullName: string): string {
  return `https://github.com/${fullName}.git`;
}

/** Argumentos de cada paso de git (exportado para probar que nada se interpola en un shell). */
export function gitSteps(
  fullName: string,
  sha: string,
  dir: string,
  opts: { depth?: number; url?: string } = {},
): string[][] {
  return [
    ['init', '--quiet', dir],
    [
      '-C',
      dir,
      'fetch',
      '--quiet',
      '--depth',
      String(opts.depth ?? 1),
      '--no-tags',
      '--no-recurse-submodules',
      opts.url ?? repoUrl(fullName),
      sha,
    ],
    ['-C', dir, 'checkout', '--quiet', '--detach', sha],
    ['-C', dir, 'rev-parse', 'HEAD'],
  ];
}

/** Trae `baseSha` (si no vino ya con el historial) para acotar el rango baseSha..sha. */
export function baseFetchStep(dir: string, url: string, baseSha: string): string[] {
  return [
    '-C',
    dir,
    'fetch',
    '--quiet',
    '--depth',
    '1',
    '--no-tags',
    '--no-recurse-submodules',
    url,
    baseSha,
  ];
}

async function fetchRepoAtSha(
  fullName: string,
  sha: string,
  dest: string,
  ctx: PrepareContext,
): Promise<void> {
  if (!ctx.githubToken && !ctx.gitRemote) throw new WorkspaceError('github_token_missing');
  const env = gitEnv(ctx.env, ctx.gitRemote ? undefined : ctx.githubToken, {
    allowFileProtocol: !!ctx.gitRemote,
  });
  const url = ctx.gitRemote ? ctx.gitRemote(fullName) : repoUrl(fullName);
  const run = (args: string[]) =>
    execArgs('git', args, { timeoutMs: GIT_TIMEOUT_MS, env, signal: ctx.signal });
  let head = '';
  const depth = ctx.history ? COMMIT_FETCH_DEPTH : 1;
  for (const args of gitSteps(fullName, sha, dest, { depth, url })) {
    const res = await run(args);
    if (res.code !== 0) {
      throw new WorkspaceError(
        `git_failed: ${args[2] ?? args[0] ?? ''}\n${res.stderr.slice(-1000)}`,
      );
    }
    head = res.stdout.trim();
  }
  if (head !== sha) throw new WorkspaceError('git_sha_mismatch');
  ctx.log(`workspace: ${fullName}@${sha.slice(0, 12)}`);
  if (ctx.history) {
    const base = ctx.history.baseSha;
    if (base) {
      const present = await run(['-C', dest, 'cat-file', '-e', `${base}^{commit}`]);
      if (present.code !== 0) {
        // Si no se puede traer, el historial queda en `error` (lo decide collectCommits).
        const res = await run(baseFetchStep(dest, url, base));
        if (res.code !== 0) ctx.log('workspace: base commit not reachable');
      }
    }
    await ctx.history.onHistory(dest);
  }
  // El historial no debe llegar a los contenedores.
  await rm(path.join(dest, '.git'), { recursive: true, force: true });
}
