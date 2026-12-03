import { access, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { GENERATED_BUNDLE_MAX_BYTES, type RunnerRequest } from '@hiremind/shared';
import { decodeBundle } from '@hiremind/shared/node';
import { downloadCapped } from './download.js';
import { copyTemplate, writeFilesInside } from './fs-safe.js';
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
}

export function templateDir(runnerHome: string, template: RunnerRequest['template']): string {
  return path.join(runnerHome, 'templates', template.toLowerCase());
}

export async function prepareWorkspace(
  req: RunnerRequest,
  dest: string,
  ctx: PrepareContext,
): Promise<void> {
  await mkdir(dest, { recursive: true, mode: 0o755 });
  if (req.workspace.kind === 'bundle') {
    const src = templateDir(ctx.runnerHome, req.template);
    try {
      await access(path.join(src, 'package.json'));
    } catch {
      throw new WorkspaceError(`template_not_available: ${req.template.toLowerCase()}`);
    }
    const data = await downloadCapped(req.workspace.url, {
      maxBytes: GENERATED_BUNDLE_MAX_BYTES,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      signal: ctx.signal,
    });
    const files = decodeBundle(data);
    await copyTemplate(src, dest);
    await writeFilesInside(dest, files);
    ctx.log(`workspace: template ${req.template.toLowerCase()} + ${files.length} file(s)`);
    return;
  }
  await fetchRepoAtSha(req.workspace.fullName, req.workspace.sha, dest, ctx);
}

/**
 * Configuración de git por variables de entorno (GIT_CONFIG_*): el token nunca aparece en la
 * línea de comandos ni en .git/config, y no hay hooks, symlinks ni protocolos locales.
 */
export function gitEnv(base: NodeJS.ProcessEnv, token: string): NodeJS.ProcessEnv {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  const entries: [string, string][] = [
    ['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basic}`],
    ['core.hooksPath', '/dev/null'],
    ['core.symlinks', 'false'],
    ['core.fsmonitor', 'false'],
    ['protocol.file.allow', 'never'],
    ['advice.detachedHead', 'false'],
  ];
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

/** Argumentos de cada paso de git (exportado para probar que nada se interpola en un shell). */
export function gitSteps(fullName: string, sha: string, dir: string): string[][] {
  return [
    ['init', '--quiet', dir],
    [
      '-C',
      dir,
      'fetch',
      '--quiet',
      '--depth',
      '1',
      '--no-tags',
      '--no-recurse-submodules',
      `https://github.com/${fullName}.git`,
      sha,
    ],
    ['-C', dir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD'],
    ['-C', dir, 'rev-parse', 'HEAD'],
  ];
}

async function fetchRepoAtSha(
  fullName: string,
  sha: string,
  dest: string,
  ctx: PrepareContext,
): Promise<void> {
  if (!ctx.githubToken) throw new WorkspaceError('github_token_missing');
  const env = gitEnv(ctx.env, ctx.githubToken);
  let head = '';
  for (const args of gitSteps(fullName, sha, dest)) {
    const res = await execArgs('git', args, { timeoutMs: GIT_TIMEOUT_MS, env, signal: ctx.signal });
    if (res.code !== 0) {
      throw new WorkspaceError(
        `git_failed: ${args[2] ?? args[0] ?? ''}\n${res.stderr.slice(-1000)}`,
      );
    }
    head = res.stdout.trim();
  }
  if (head !== sha) throw new WorkspaceError('git_sha_mismatch');
  // El historial no se necesita y no debe llegar a los contenedores.
  await rm(path.join(dest, '.git'), { recursive: true, force: true });
  ctx.log(`workspace: ${fullName}@${sha.slice(0, 12)}`);
}
