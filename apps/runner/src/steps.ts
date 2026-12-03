import { sandboxFlags } from './docker.js';
import type { TemplateStrategy } from './strategy.js';

/**
 * Argumentos de `docker` de cada paso de la corrida. Funciones puras (sin E/S) para poder probar
 * el aislamiento: red, solo lectura, usuario y montajes. Ningún valor viene de la petición.
 */

export const APP_PORT = 3000;
/**
 * Alias de la app en la red interna. Nunca `app`: `.app` es un TLD con HSTS precargado y
 * Chromium reescribe `http://app:3000` a https (lo mismo con `dev`, `page`...).
 */
export const APP_NETWORK_ALIAS = 'challenge-app';
export const CHALLENGE_BASE_URL = `http://${APP_NETWORK_ALIAS}:${APP_PORT}`;
/** Dónde se monta el workspace del candidato (WORKDIR de docker/app). */
const WORKSPACE_MOUNT = '/app';

export const NPM_CI = [
  'npm',
  'ci',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--loglevel=warn',
];

export interface StepContext {
  workspace: string;
  appImage: string;
  /** uid:gid del host: lo que escribe npm (node_modules, dist) se puede borrar después. */
  hostUser: string;
  /**
   * node_modules de la instalación única, montado en solo lectura sobre `/app/node_modules`
   * (variantes de QA: su workspace es una copia sin dependencias y nunca se instala dos veces).
   */
  nodeModules?: string;
}

/**
 * Contenedor efímero sobre el workspace con escritura (instalar o compilar). `network` es
 * `bridge` solo para instalar; compilar va con `none`.
 */
export function workspaceStepArgs(
  ctx: StepContext,
  name: string,
  network: 'bridge' | 'none',
  command: readonly string[],
): string[] {
  return [
    'run',
    '--rm',
    '--name',
    name,
    '--network',
    network,
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=1g',
    '--user',
    ctx.hostUser,
    ...sandboxFlags(),
    '-v',
    `${ctx.workspace}:${WORKSPACE_MOUNT}`,
    '-w',
    WORKSPACE_MOUNT,
    '-e',
    'HOME=/tmp',
    '-e',
    'npm_config_cache=/tmp/.npm',
    ctx.appImage,
    ...command,
  ];
}

/** La app del candidato: red interna sin salida, workspace en solo lectura, usuario fijo. */
export function appArgs(ctx: StepContext, name: string, network: string): string[] {
  return [
    'run',
    '-d',
    '--name',
    name,
    '--network',
    network,
    '--network-alias',
    APP_NETWORK_ALIAS,
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=256m',
    '--user',
    '1000:1000',
    ...sandboxFlags(),
    '-v',
    `${ctx.workspace}:${WORKSPACE_MOUNT}:ro`,
    ...(ctx.nodeModules ? ['-v', `${ctx.nodeModules}:${WORKSPACE_MOUNT}/node_modules:ro`] : []),
    '-w',
    WORKSPACE_MOUNT,
    '-e',
    `PORT=${APP_PORT}`,
    '-e',
    'NODE_ENV=production',
    '-e',
    'HOME=/tmp',
    '-e',
    'npm_config_cache=/tmp/.npm',
    ctx.appImage,
    'npm',
    'start',
  ];
}

/** Contenedor de tests ocultos: misma red interna, tests en solo lectura, reporte a `out`. */
export function testsArgs(
  strategy: TemplateStrategy,
  opts: { name: string; network: string; image: string; hiddenDir: string; outDir: string },
): string[] {
  const t = strategy.tests;
  return [
    'run',
    '--rm',
    '--name',
    opts.name,
    '--network',
    opts.network,
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=256m',
    '--user',
    t.user,
    ...sandboxFlags({ pidsLimit: t.pidsLimit }),
    ...t.extraFlags,
    '-v',
    `${opts.hiddenDir}:${t.testsMount}:ro`,
    '-v',
    `${opts.outDir}:${t.outMount}`,
    '-e',
    `CHALLENGE_BASE_URL=${CHALLENGE_BASE_URL}`,
    opts.image,
    ...t.command,
  ];
}
