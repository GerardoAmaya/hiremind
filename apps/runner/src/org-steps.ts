import type { HiremindConfig, OrgRepoRuntime } from '@hiremind/shared';
import { sandboxFlags } from './docker.js';
import { APP_NETWORK_ALIAS } from './steps.js';

/**
 * F4.6 · Argumentos de `docker` para repos de empresa (cualquier runtime). Funciones puras, como
 * steps.ts, para probar el aislamiento. Los comandos de hiremind.yml (`install`, `start`) van
 * SIEMPRE como un único elemento de argv tras `sh -c` y se ejecutan dentro del contenedor del
 * runtime: nunca se interpolan en una cadena de shell del host.
 *
 * Montajes:
 *   /app             workspace (escritura solo al instalar; solo lectura al arrancar)
 *   /home/hiremind   HOME persistente entre instalar y arrancar: dependencias de usuario de pip
 *                    (~/.local), repositorio de Maven (~/.m2)... (misma regla de escritura)
 */

export const ORG_WORKSPACE_MOUNT = '/app';
export const ORG_HOME_MOUNT = '/home/hiremind';

export interface RuntimeImage {
  /** Repositorio local de la imagen; el tag es el hash de `docker/<contextDir>`. */
  repository: string;
  contextDir: string;
}

/** Imagen de cada runtime. node22 reutiliza la imagen de la app de las plantillas. */
export const RUNTIME_IMAGES: Readonly<Record<OrgRepoRuntime, RuntimeImage>> = {
  node22: { repository: 'hiremind-runner-app', contextDir: 'app' },
  'python3.12': { repository: 'hiremind-runner-python', contextDir: 'python' },
  java21: { repository: 'hiremind-runner-java', contextDir: 'java' },
};

/** Más hilos al instalar (Maven y npm abren varios). */
export const ORG_INSTALL_PIDS_LIMIT = 512;

export interface OrgStepContext {
  workspace: string;
  home: string;
  image: string;
  /** uid:gid del host: lo que escribe la instalación se puede borrar después. */
  hostUser: string;
  /** `workdir` de hiremind.yml ('' = raíz del repo). Ya validado por el esquema compartido. */
  workdir: string;
}

export function containerWorkdir(workdir: string): string {
  return workdir ? `${ORG_WORKSPACE_MOUNT}/${workdir}` : ORG_WORKSPACE_MOUNT;
}

export function orgBaseUrl(port: number): string {
  return `http://${APP_NETWORK_ALIAS}:${String(port)}`;
}

/** Variables comunes: HOME persistente y cachés de npm/pip en el tmpfs (no se guardan). */
function commonEnv(): string[] {
  return [
    '-e',
    `HOME=${ORG_HOME_MOUNT}`,
    '-e',
    'npm_config_cache=/tmp/.npm',
    '-e',
    'PIP_CACHE_DIR=/tmp/.pip-cache',
    '-e',
    'CI=1',
  ];
}

/** `install` de hiremind.yml: CON red (descarga de dependencias), workspace y HOME con escritura. */
export function orgInstallArgs(ctx: OrgStepContext, name: string, command: string): string[] {
  return [
    'run',
    '--rm',
    '--name',
    name,
    '--network',
    'bridge',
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
    '-w',
    containerWorkdir(ctx.workdir),
    ...commonEnv(),
    ctx.image,
    'sh',
    '-c',
    command,
  ];
}

/**
 * Tras instalar (sin red): lectura para todos en workspace y HOME, así la app (usuario 1000)
 * puede leer lo que instaló el usuario del host. `chmod -R` no sigue symlinks al recorrer.
 */
export function orgPermissionsArgs(ctx: OrgStepContext, name: string): string[] {
  return [
    'run',
    '--rm',
    '--name',
    name,
    '--network',
    'none',
    '--read-only',
    '--user',
    ctx.hostUser,
    ...sandboxFlags(),
    '-v',
    `${ctx.workspace}:${ORG_WORKSPACE_MOUNT}`,
    '-v',
    `${ctx.home}:${ORG_HOME_MOUNT}`,
    ctx.image,
    'chmod',
    '-R',
    'a+rX',
    ORG_WORKSPACE_MOUNT,
    ORG_HOME_MOUNT,
  ];
}

/**
 * `start` de hiremind.yml: red interna sin salida a internet (compartida solo con el sondeo de
 * salud y los tests), workspace y HOME en solo lectura, usuario fijo sin privilegios.
 */
export function orgAppArgs(
  ctx: OrgStepContext,
  name: string,
  network: string,
  config: HiremindConfig,
): string[] {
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
    `${ctx.workspace}:${ORG_WORKSPACE_MOUNT}:ro`,
    '-v',
    `${ctx.home}:${ORG_HOME_MOUNT}:ro`,
    '-w',
    containerWorkdir(ctx.workdir),
    ...commonEnv(),
    '-e',
    `PORT=${String(config.port)}`,
    '-e',
    'NODE_ENV=production',
    ctx.image,
    'sh',
    '-c',
    config.start,
  ];
}

/**
 * Espera el health check desde la red interna (con la imagen de tests, que trae Node): sirve
 * igual para cualquier runtime, sin herramientas extra en la imagen de la app. Cualquier 2xx vale.
 */
export const HEALTH_PROBE_SCRIPT = `
const url = process.argv[1];
const deadline = Date.now() + Number(process.argv[2]);
(async () => {
  for (;;) {
    try {
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
      if (r.status >= 200 && r.status < 300) process.exit(0);
    } catch {}
    if (Date.now() > deadline) process.exit(1);
    await new Promise((r) => setTimeout(r, 500));
  }
})();
`;

export function healthProbeArgs(opts: {
  name: string;
  network: string;
  image: string;
  url: string;
  timeoutMs: number;
}): string[] {
  return [
    'run',
    '--rm',
    '--name',
    opts.name,
    '--network',
    opts.network,
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=16m',
    '--user',
    '1000:1000',
    ...sandboxFlags({ pidsLimit: 64 }),
    opts.image,
    'node',
    '-e',
    HEALTH_PROBE_SCRIPT,
    opts.url,
    String(opts.timeoutMs),
  ];
}
