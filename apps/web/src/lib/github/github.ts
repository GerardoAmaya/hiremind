import {
  githubSetupResultSchema,
  type ChallengeTemplateKey,
  type GithubConnectionResponse,
  type HiremindConfig,
  type OrgRepoRuntime,
} from '@hiremind/shared';

/** Primeros 7 caracteres del commit, como GitHub. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

// ---------------------------------------------------------------------------------------------
// Resultado del callback de instalación (query del redirect de la API a la web)
// ---------------------------------------------------------------------------------------------

export type SetupErrorReason =
  'invalid_state' | 'not_authorized' | 'already_bound' | 'cancelled' | 'unavailable' | 'unknown';

export type SetupNotice = { kind: 'connected' } | { kind: 'error'; reason: SetupErrorReason };

type QueryValue = string | string[] | undefined;

/**
 * Alias tolerados además del contrato (`?result=<githubSetupResult>`): la forma
 * `?github=connected|error&reason=…`. Cualquier otro valor se trata como error desconocido; el
 * texto de la URL nunca se pinta, solo se usa para elegir un mensaje fijo.
 */
const REASON_ALIASES: Readonly<Record<string, SetupErrorReason>> = {
  invalid_state: 'invalid_state',
  state_invalid: 'invalid_state',
  not_authorized: 'not_authorized',
  installation_not_owned: 'not_authorized',
  already_bound: 'already_bound',
  installation_taken: 'already_bound',
  cancelled: 'cancelled',
  unavailable: 'unavailable',
  disabled: 'unavailable',
};

function first(value: QueryValue): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  // Tope defensivo: un valor enorme no es ninguno de los esperados.
  return raw && raw.length <= 64 ? raw : raw ? '' : undefined;
}

function reasonFrom(value: string | undefined): SetupErrorReason {
  return (value && REASON_ALIASES[value]) || 'unknown';
}

/** Lee el aviso del callback. null si la URL no trae ninguno. */
export function parseSetupResult(params: {
  readonly result?: QueryValue;
  readonly github?: QueryValue;
  readonly reason?: QueryValue;
}): SetupNotice | null {
  const result = first(params.result);
  if (result !== undefined) {
    const parsed = githubSetupResultSchema.safeParse(result);
    if (parsed.success && parsed.data === 'connected') return { kind: 'connected' };
    return { kind: 'error', reason: parsed.success ? reasonFrom(parsed.data) : 'unknown' };
  }
  const github = first(params.github);
  if (github === undefined) return null;
  if (github === 'connected') return { kind: 'connected' };
  return { kind: 'error', reason: reasonFrom(first(params.reason)) };
}

/** Parámetros del callback que se quitan de la URL tras mostrar el aviso. */
export const SETUP_QUERY_KEYS = ['result', 'github', 'reason'] as const;

/** Misma URL sin los parámetros del callback (conserva el resto y el hash). */
export function stripSetupQuery(href: string): string {
  const url = new URL(href, 'http://hiremind.invalid');
  for (const key of SETUP_QUERY_KEYS) url.searchParams.delete(key);
  const search = url.searchParams.toString();
  return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
}

// ---------------------------------------------------------------------------------------------
// Origen del reto: plantilla de HireMind o repo propio
// ---------------------------------------------------------------------------------------------

/** Plantillas de código (CODE). Solo API admite repo propio en F4.6 (sin Playwright/fullstack). */
export const CODE_TEMPLATES: readonly ChallengeTemplateKey[] = ['API', 'FULLSTACK'];
export const ORG_REPO_TEMPLATES: readonly ChallengeTemplateKey[] = ['API'];

export interface OrgRepoOption {
  readonly repoFullName: string;
  readonly commitSha: string;
  readonly runtime: OrgRepoRuntime;
}

/**
 * Repo propio elegible para generar: función activa, conexión ACTIVE, repo elegido y su última
 * validación correcta. Si falta algo, null (la API respondería 409).
 */
export function usableOrgRepo(response: GithubConnectionResponse | null): OrgRepoOption | null {
  const connection = response?.enabled ? response.connection : null;
  if (!connection || connection.status !== 'ACTIVE' || !connection.repo) return null;
  const validation = connection.lastValidation;
  if (!validation?.ok) return null;
  return {
    repoFullName: connection.repo.fullName,
    commitSha: validation.commitSha,
    runtime: validation.config.runtime,
  };
}

// ---------------------------------------------------------------------------------------------
// hiremind.yml
// ---------------------------------------------------------------------------------------------

/** Ejemplos listos para copiar, uno por runtime inicial (validan con hiremindConfigSchema). */
export const EXAMPLE_CONFIGS: Readonly<Record<OrgRepoRuntime, HiremindConfig>> = {
  node22: {
    version: 1,
    runtime: 'node22',
    install: 'npm ci',
    start: 'npm start',
    port: 3000,
    health: '/health',
  },
  'python3.12': {
    version: 1,
    runtime: 'python3.12',
    install: 'pip install -r requirements.txt',
    start: 'uvicorn app.main:app --host 0.0.0.0 --port 8000',
    port: 8000,
    health: '/health',
  },
  java21: {
    version: 1,
    runtime: 'java21',
    install: './mvnw -q -DskipTests package',
    start: 'java -jar target/app.jar',
    port: 8080,
    health: '/actuator/health',
  },
};

const CONFIG_KEYS = [
  'version',
  'runtime',
  'install',
  'start',
  'port',
  'health',
  'workdir',
] as const;

/** YAML plano de una configuración (todos los valores son escalares de una línea). */
export function toYaml(config: HiremindConfig): string {
  return CONFIG_KEYS.filter((key) => config[key] !== undefined)
    .map((key) => `${key}: ${String(config[key])}`)
    .join('\n');
}

/**
 * Ruta de un problema de validación en notación legible: `install`, `services[0].port`.
 * null = el documento entero (YAML ilegible o no es un objeto).
 */
export function issuePath(path: readonly (string | number)[]): string | null {
  if (path.length === 0) return null;
  return path
    .map((part, index) =>
      typeof part === 'number' ? `[${part}]` : index === 0 ? part : `.${part}`,
    )
    .join('');
}
