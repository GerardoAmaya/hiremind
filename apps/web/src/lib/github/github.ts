import {
  githubSetupResultSchema,
  type ChallengeTemplateKey,
  type GithubConnectionResponse,
  ownChallengeLevel,
  type HiremindConfig,
  type OrgRepoRuntime,
  type OwnChallengeLevel,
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
  /** Reto propio detectado de hiremind.yml (qué escribe la IA y qué trae la empresa). */
  readonly level: OwnChallengeLevel;
  /** HUs propias leídas al validar (solo nivel own_stories). */
  readonly storyCount: number | null;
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
    level: ownChallengeLevel(validation.config),
    storyCount: validation.storyCount ?? null,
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

// ---------------------------------------------------------------------------------------------
// Reto propio: ejemplos copiables (idénticos a examples/own-challenge/, lo comprueba un test)
// ---------------------------------------------------------------------------------------------

/** Nivel 1 con las historias en un markdown del repo. */
export const OWN_STORIES_FILE_YML = `version: 1
runtime: node22
install: npm ci
start: npm start
port: 3000
health: /health
stories: docs/historias.md
`;

/** Markdown de historias de ejemplo (formato estricto, ver own-stories.ts en shared). */
export const OWN_STORIES_MARKDOWN = `# Historias de usuario del reto

Todo lo que va antes de la primera historia se ignora (sirve para notas internas).

## HU-1: Reponer el stock de un libro

Como encargado del inventario quiero sumar unidades al stock de un libro para reflejar lo que
llega del proveedor.
Difficulty: EASY

### AC-1

- Given: existe el libro 1 con stock 5
- When: hago POST /books/1/restock con {"quantity": 3}
- Then: recibo 200 y el libro con stock 8

### AC-2

- Given: existe el libro 1
- When: hago POST /books/1/restock con {"quantity": 0}
- Then: recibo 400 con {"error": "validation_failed"}

## HU-2: Buscar libros por autor

Como cliente quiero filtrar el catálogo por autor para encontrar rápido lo que busco.
Difficulty: MEDIUM

### AC-1

- Given: hay libros de varios autores
- When: hago GET /books?author=borges
- Then: recibo 200 solo con los libros cuyo autor contiene "borges", sin distinguir mayúsculas
`;

/** Nivel 1 con las historias en línea dentro de hiremind.yml. */
export const OWN_STORIES_INLINE_YML = `version: 1
runtime: node22
install: npm ci
start: npm start
port: 3000
health: /health
stories:
  - id: HU-1
    title: Reponer el stock de un libro
    description: Como encargado del inventario quiero sumar unidades al stock de un libro.
    difficulty: EASY
    criteria:
      - given: existe el libro 1 con stock 5
        when: hago POST /books/1/restock con {"quantity":3}
        then: recibo 200 y el libro con stock 8
      - given: existe el libro 1
        when: hago POST /books/1/restock con {"quantity":0}
        then: recibo 400 con {"error":"validation_failed"}
`;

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
