import {
  HIREMIND_CONFIG_FILE,
  ORG_REPO_AI_CONTEXT_MAX_BYTES,
  ORG_REPO_AI_FILE_MAX_BYTES,
} from '@hiremind/shared';
import type { SnapshotEntry } from './tarball.js';

/**
 * Contexto del repo de la empresa para la IA, con presupuesto fijo de bytes (ahorra tokens):
 * árbol de archivos + hiremind.yml + README + una selección acotada de archivos fuente, primero
 * los que definen la API (rutas, controladores, entrypoints, manifiestos). Se omiten lockfiles,
 * binarios, carpetas generadas o de terceros y archivos mayores al tope por archivo.
 * El contenido es dato NO confiable: el prompt lo envuelve como tal.
 */

export interface RepoContextFile {
  path: string;
  content: string;
}

export interface RepoContext {
  /** Árbol (una ruta por línea), recortado si no cabe. */
  tree: string;
  files: RepoContextFile[];
  /** Bytes usados (árbol + archivos). */
  bytes: number;
  /** Archivos que no entraron (por presupuesto o reglas). */
  omitted: number;
  totalFiles: number;
}

export interface ContextBudget {
  totalBytes?: number;
  fileBytes?: number;
  /** Parte del presupuesto que puede usar el árbol. */
  treeBytes?: number;
}

const LOCKFILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'npm-shrinkwrap.json',
  'poetry.lock',
  'pipfile.lock',
  'uv.lock',
  'gemfile.lock',
  'composer.lock',
  'cargo.lock',
  'go.sum',
  'gradle.lockfile',
]);

const SKIPPED_DIRS = new Set([
  'node_modules',
  'vendor',
  'dist',
  'build',
  'out',
  'target',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  '.git',
  '.github',
  '.idea',
  '.vscode',
  'coverage',
  '.next',
  '.gradle',
  '.mvn',
  '.pytest_cache',
  '.mypy_cache',
]);

const SOURCE_EXT = /\.(?:ts|tsx|js|mjs|cjs|py|java|kt|go|rb|cs|php|rs)$/i;
const TEXT_EXT =
  /\.(?:ts|tsx|js|mjs|cjs|py|java|kt|go|rb|cs|php|rs|json|ya?ml|toml|xml|gradle|properties|md|txt|sql|cfg|ini|env\.example)$/i;
const MANIFESTS = new Set([
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  'setup.cfg',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'go.mod',
  'tsconfig.json',
  'dockerfile',
]);
const API_HINT =
  /(?:^|[/_.-])(?:routes?|router|controllers?|handlers?|api|endpoints?|resources?|views|urls|app|main|server|index|application)(?:[/_.-]|$)/i;
const TEST_HINT = /(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)|\.(?:test|spec)\.[a-z]+$|_test\.py$/i;

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** ¿Debe quedar fuera del contexto por reglas (no por presupuesto)? */
export function isExcludedFromContext(path: string): boolean {
  const parts = path.split('/');
  if (parts.slice(0, -1).some((p) => SKIPPED_DIRS.has(p.toLowerCase()))) return true;
  const name = baseName(path).toLowerCase();
  if (LOCKFILES.has(name)) return true;
  if (/\.min\.(?:js|css)$|\.map$/.test(name)) return true;
  return false;
}

function isText(content: Buffer): boolean {
  if (content.includes(0)) return false;
  return Buffer.from(content.toString('utf8'), 'utf8').equals(content);
}

/** Prioridad (mayor = antes). Exportado para probar el orden. */
export function contextPriority(path: string): number {
  const name = baseName(path).toLowerCase();
  const depth = path.split('/').length;
  if (path === HIREMIND_CONFIG_FILE) return 1000;
  if (depth === 1 && /^readme(?:\.md|\.txt)?$/.test(name)) return 900;
  if (depth <= 2 && MANIFESTS.has(name)) return 800;
  if (TEST_HINT.test(path)) return SOURCE_EXT.test(name) ? 150 : 50;
  if (SOURCE_EXT.test(name)) {
    const hint = API_HINT.test(path) ? 300 : 0;
    // Más cerca de la raíz, antes (a igualdad de pista).
    return 400 + hint - Math.min(depth, 10) * 10;
  }
  if (TEXT_EXT.test(name)) return 100 - Math.min(depth, 10);
  return 0;
}

export function buildRepoContext(
  entries: readonly SnapshotEntry[],
  budget: ContextBudget = {},
): RepoContext {
  const total = budget.totalBytes ?? ORG_REPO_AI_CONTEXT_MAX_BYTES;
  const perFile = budget.fileBytes ?? ORG_REPO_AI_FILE_MAX_BYTES;
  const treeCap = budget.treeBytes ?? Math.floor(total / 5);

  const visible = entries
    .map((e) => e.path)
    .filter((p) => !isExcludedFromContext(p))
    .sort((a, b) => a.localeCompare(b, 'en'));
  let tree = '';
  let listed = 0;
  for (const path of visible) {
    const line = `${path}\n`;
    if (Buffer.byteLength(tree + line) > treeCap) break;
    tree += line;
    listed += 1;
  }
  if (listed < visible.length) tree += `… (${String(visible.length - listed)} more files)\n`;

  let used = Buffer.byteLength(tree);
  const candidates = entries
    .filter((e) => !isExcludedFromContext(e.path))
    .filter((e) => e.content.length <= perFile && isText(e.content))
    .map((e) => ({ entry: e, priority: contextPriority(e.path) }))
    .filter((c) => c.priority > 0)
    .sort((a, b) => b.priority - a.priority || a.entry.path.localeCompare(b.entry.path, 'en'));

  const files: RepoContextFile[] = [];
  for (const { entry } of candidates) {
    // Cabecera aproximada del bloque (ruta + delimitadores del prompt).
    const cost = entry.content.length + entry.path.length + 32;
    if (used + cost > total) continue;
    files.push({ path: entry.path, content: entry.content.toString('utf8') });
    used += cost;
  }
  return {
    tree,
    files,
    bytes: used,
    omitted: entries.length - files.length,
    totalFiles: entries.length,
  };
}
