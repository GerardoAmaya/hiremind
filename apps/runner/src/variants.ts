import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunnerResult, RunnerVariant, TestCaseResult } from '@hiremind/shared';
import { copyTemplate, resolveInside, UnsafePathError } from './fs-safe.js';

/**
 * Variantes de QA (purpose VALIDATE_QA): una copia del workspace preparado (plantilla + app de
 * referencia) con los reemplazos exactos de una falla sembrada (o de todas, ALL_BUGS).
 *
 * Reglas de un reemplazo (ver bugReplacementSchema):
 * - `find` aparece EXACTAMENTE una vez en el archivo ORIGINAL (antes de aplicar los demás).
 * - Dos reemplazos del mismo archivo no pueden solaparse (sus `find` no comparten caracteres).
 * - La ruta pasa por resolveInside y no puede ser un symlink ni salir del workspace.
 * Cualquier violación invalida la variante completa (outcome `error`, código `internal`).
 */

export type ReplacementFailure =
  'unsafe_path' | 'file_missing' | 'find_not_found' | 'find_not_unique' | 'overlapping';

export class ReplacementError extends Error {
  constructor(
    readonly reason: ReplacementFailure,
    readonly file: string,
  ) {
    // La ruta ya pasó por el esquema (src/...), no lleva secretos; el contenido nunca se incluye.
    super(`${reason}: ${file}`);
  }
}

export interface Replacement {
  path: string;
  find: string;
  replace: string;
}

/** Posición de `find` si aparece exactamente una vez (cuenta también apariciones solapadas). */
function uniqueIndex(content: string, find: string, file: string): number {
  const first = content.indexOf(find);
  if (first === -1) throw new ReplacementError('find_not_found', file);
  if (content.indexOf(find, first + 1) !== -1) throw new ReplacementError('find_not_unique', file);
  return first;
}

/**
 * Aplica sobre `content` los reemplazos de UN archivo. Todas las posiciones se calculan sobre el
 * original y se aplican de atrás hacia adelante, así el orden de la lista no cambia el resultado.
 */
export function applyToContent(
  content: string,
  replacements: readonly Pick<Replacement, 'find' | 'replace'>[],
  file: string,
): string {
  const spans = replacements
    .map((r) => {
      const start = uniqueIndex(content, r.find, file);
      return { start, end: start + r.find.length, replace: r.replace };
    })
    .sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1];
    const cur = spans[i];
    if (prev && cur && cur.start < prev.end) throw new ReplacementError('overlapping', file);
  }
  let out = content;
  for (let i = spans.length - 1; i >= 0; i--) {
    const s = spans[i];
    if (s) out = out.slice(0, s.start) + s.replace + out.slice(s.end);
  }
  return out;
}

/** Agrupa por archivo conservando el orden de aparición de cada ruta. */
export function groupByFile(replacements: readonly Replacement[]): Map<string, Replacement[]> {
  const byFile = new Map<string, Replacement[]>();
  for (const r of replacements) {
    const list = byFile.get(r.path);
    if (list) list.push(r);
    else byFile.set(r.path, [r]);
  }
  return byFile;
}

/**
 * Comprueba los reemplazos contra un conjunto de archivos en memoria (p. ej. `referenceApp`) sin
 * tocar el disco. Lanza ReplacementError en la primera violación.
 */
export function checkReplacements(
  files: readonly { path: string; content: string }[],
  replacements: readonly Replacement[],
): void {
  const contents = new Map(files.map((f) => [f.path, f.content]));
  for (const [file, list] of groupByFile(replacements)) {
    const content = contents.get(file);
    if (content === undefined) throw new ReplacementError('file_missing', file);
    applyToContent(content, list, file);
  }
}

/**
 * Aplica los reemplazos dentro de `root`. Valida y calcula TODO antes de escribir el primer
 * archivo: la variante se aplica entera o no se aplica.
 */
export async function applyReplacements(
  root: string,
  replacements: readonly Replacement[],
): Promise<void> {
  const realRoot = await realpath(root);
  const pending: { target: string; content: string }[] = [];
  for (const [file, list] of groupByFile(replacements)) {
    let target: string;
    try {
      target = resolveInside(root, file);
    } catch (err) {
      if (err instanceof UnsafePathError) throw new ReplacementError('unsafe_path', file);
      throw err;
    }
    const info = await lstat(target).catch(() => null);
    if (!info) throw new ReplacementError('file_missing', file);
    if (!info.isFile()) throw new ReplacementError('unsafe_path', file);
    // Un directorio intermedio no puede ser un symlink que saque la escritura de la raíz.
    const realDir = await realpath(path.dirname(target));
    if (realDir !== realRoot && !realDir.startsWith(realRoot + path.sep)) {
      throw new ReplacementError('unsafe_path', file);
    }
    const original = await readFile(target, 'utf8');
    pending.push({ target, content: applyToContent(original, list, file) });
  }
  for (const p of pending) await writeFile(p.target, p.content, { mode: 0o644 });
}

/**
 * Copia el workspace preparado (sin node_modules: se monta el de la instalación única en solo
 * lectura) y aplica la variante. Deja `node_modules/` vacío como punto de montaje: el workspace
 * de la variante se monta en solo lectura y Docker no podría crearlo.
 */
export async function prepareVariant(
  baseWorkspace: string,
  dest: string,
  variant: RunnerVariant,
): Promise<void> {
  await mkdir(dest, { recursive: true, mode: 0o755 });
  await copyTemplate(baseWorkspace, dest);
  await mkdir(path.join(dest, 'node_modules'), { mode: 0o755 });
  await applyReplacements(dest, variant.replacements);
}

export type VariantResult = NonNullable<RunnerResult['variants']>[number];
type ErrorCode = NonNullable<RunnerResult['errorCode']>;

/** Resultado de una variante: tests completos o error con código (sin tests). */
export function variantResult(
  key: string,
  outcome: { tests: TestCaseResult[] } | { errorCode: ErrorCode },
): VariantResult {
  if ('errorCode' in outcome) {
    return { key, outcome: 'error', errorCode: outcome.errorCode, tests: [] };
  }
  return { key, outcome: 'completed', tests: outcome.tests };
}

/** Línea de log de una variante (nunca incluye mensajes de los tests). */
export function describeVariant(v: VariantResult): string {
  if (v.outcome === 'error') return `${v.key}: error (${v.errorCode ?? 'internal'})`;
  const failed = v.tests.filter((t) => t.status === 'failed').length;
  return `${v.key}: ${failed}/${v.tests.length} hidden tests failed`;
}
