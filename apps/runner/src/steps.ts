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

/** Dónde ven el reporte las herramientas de señales (montaje con escritura, solo esa carpeta). */
export const SIGNALS_OUT_MOUNT = '/out';

/**
 * Paso de señales estáticas (tsc, ESLint, tests del candidato): sin red, workspace en solo
 * lectura, usuario fijo sin privilegios y, si hace falta, una carpeta de salida propia.
 */
export function staticStepArgs(
  ctx: StepContext,
  opts: { name: string; image: string; outDir?: string; command: readonly string[] },
): string[] {
  return [
    'run',
    '--rm',
    '--name',
    opts.name,
    '--network',
    'none',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=512m',
    '--user',
    '1000:1000',
    ...sandboxFlags(),
    '-v',
    `${ctx.workspace}:${WORKSPACE_MOUNT}:ro`,
    ...(opts.outDir ? ['-v', `${opts.outDir}:${SIGNALS_OUT_MOUNT}`] : []),
    '-w',
    WORKSPACE_MOUNT,
    '-e',
    'HOME=/tmp',
    '-e',
    'npm_config_cache=/tmp/.npm',
    opts.image,
    ...opts.command,
  ];
}

export const NPM_AUDIT = ['npm', 'audit', '--json', '--package-lock-only', '--audit-level=none'];

/**
 * `npm audit` en la fase de instalación: con red (como `npm ci`) pero en solo lectura; solo lee el
 * lockfile y no ejecuta scripts. Sin red o con el registro caído, la señal queda `error`.
 */
export function auditArgs(ctx: StepContext, name: string): string[] {
  return [
    'run',
    '--rm',
    '--name',
    name,
    '--network',
    'bridge',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=256m',
    '--user',
    '1000:1000',
    ...sandboxFlags(),
    '-v',
    `${ctx.workspace}:${WORKSPACE_MOUNT}:ro`,
    '-w',
    WORKSPACE_MOUNT,
    '-e',
    'HOME=/tmp',
    '-e',
    'npm_config_cache=/tmp/.npm',
    ctx.appImage,
    ...NPM_AUDIT,
  ];
}

/**
 * Contenedor de tests: misma red interna, tests en solo lectura, reporte a `out`. Los tests son
 * los ocultos o, en GRADE de QA, los del candidato (copiados con las comprobaciones de rutas).
 */
export function testsArgs(
  strategy: TemplateStrategy,
  opts: {
    name: string;
    network: string;
    image: string;
    hiddenDir: string;
    outDir: string;
    /** F4.6: URL de la app si no escucha en APP_PORT (repos de empresa). */
    baseUrl?: string;
  },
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
    `CHALLENGE_BASE_URL=${opts.baseUrl ?? CHALLENGE_BASE_URL}`,
    opts.image,
    ...t.command,
  ];
}
