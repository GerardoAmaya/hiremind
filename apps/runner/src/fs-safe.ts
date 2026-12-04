import { cp, lstat, mkdir, readdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { GeneratedFile } from '@hiremind/shared';

/**
 * Escritura segura de archivos que vienen de fuera (paquete de la IA, tests ocultos).
 * Ninguna ruta puede salir del directorio raíz: ni con `..`, ni absoluta, ni por un symlink.
 */

export class UnsafePathError extends Error {
  constructor() {
    super('unsafe_path');
  }
}

const SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Segmento de una ruta dentro de un tarball de repo (F4.6): un repo real puede tener espacios,
 * `@`, `[id]`, acentos... Se aceptan, pero nunca caracteres de control, `/`, `\\` ni `:`.
 */
// eslint-disable-next-line no-control-regex -- se rechazan justamente los de control
export const ARCHIVE_SEGMENT = /^[^\u0000-\u001f\u007f/\\:]{1,255}$/;

export interface ResolveOptions {
  /** Lista blanca de cada segmento (por defecto letras, dígitos, `.`, `_` y `-`). */
  segment?: RegExp;
  /** Largo máximo de la ruta relativa (por defecto 200). */
  maxLength?: number;
}

/** Resuelve `rel` dentro de `root` o lanza UnsafePathError. No toca el disco. */
export function resolveInside(root: string, rel: string, opts: ResolveOptions = {}): string {
  const segmentRe = opts.segment ?? SEGMENT;
  const maxLength = opts.maxLength ?? 200;
  if (rel.length === 0 || rel.length > maxLength || rel.includes('\0') || rel.includes('\\')) {
    throw new UnsafePathError();
  }
  if (path.isAbsolute(rel) || rel.startsWith('/')) throw new UnsafePathError();
  const segments = rel.split('/');
  for (const s of segments) {
    if (s === '' || s === '.' || s === '..' || !segmentRe.test(s)) throw new UnsafePathError();
  }
  const base = path.resolve(root);
  const target = path.resolve(base, ...segments);
  if (!target.startsWith(base + path.sep)) throw new UnsafePathError();
  return target;
}

export function isInside(base: string, candidate: string): boolean {
  return candidate === base || candidate.startsWith(base + path.sep);
}

/**
 * Escribe los archivos bajo `root`. Comprueba con realpath que el directorio padre real siga
 * dentro de la raíz (un symlink previo no puede redirigir la escritura) y reemplaza symlinks.
 */
export async function writeFilesInside(
  root: string,
  files: readonly Pick<GeneratedFile, 'path' | 'content'>[],
): Promise<void> {
  // Valida todas las rutas antes de escribir la primera: el paquete se acepta entero o nada.
  const targets = files.map((f) => ({ target: resolveInside(root, f.path), content: f.content }));
  const realRoot = await realpath(root);
  for (const { target, content } of targets) {
    const dir = path.dirname(target);
    await mkdir(dir, { recursive: true, mode: 0o755 });
    const realDir = await realpath(dir);
    if (!isInside(realRoot, realDir)) throw new UnsafePathError();
    const existing = await lstat(target).catch(() => null);
    if (existing?.isSymbolicLink()) await unlink(target);
    else if (existing && !existing.isFile()) throw new UnsafePathError();
    await writeFile(target, content, { mode: 0o644 });
  }
}

const SKIPPED_TEMPLATE_ENTRIES = new Set(['node_modules', '.git', 'dist', 'coverage']);

/** Copia la plantilla sin node_modules ni artefactos locales y sin seguir symlinks. */
export async function copyTemplate(templateDir: string, dest: string): Promise<void> {
  await cp(templateDir, dest, {
    recursive: true,
    errorOnExist: false,
    verbatimSymlinks: true,
    filter: (src) => {
      const name = path.basename(src);
      return !SKIPPED_TEMPLATE_ENTRIES.has(name);
    },
  });
}

export interface CollectLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxDepth: number;
}

/**
 * Lee los archivos regulares bajo `root/subdir` (p. ej. `tests/` del repo del candidato) para
 * copiarlos con writeFilesInside. No sigue symlinks, salta `node_modules`, nombres fuera de la
 * lista blanca de resolveInside y archivos grandes; corta en los topes. Las rutas devueltas son
 * relativas a `subdir`. `skipped` cuenta lo descartado (va al log, sin nombres).
 */
export async function collectFilesInside(
  root: string,
  subdir: string,
  limits: CollectLimits,
): Promise<{ files: { path: string; content: string }[]; skipped: number }> {
  const files: { path: string; content: string }[] = [];
  let skipped = 0;
  let total = 0;
  const base = resolveInside(root, subdir);
  const info = await lstat(base).catch(() => null);
  if (!info?.isDirectory()) return { files, skipped };
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink() || entry.name === 'node_modules') {
        skipped++;
        continue;
      }
      try {
        resolveInside(base, relPath);
      } catch {
        skipped++;
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth >= limits.maxDepth) skipped++;
        else await walk(full, relPath, depth + 1);
        continue;
      }
      if (!entry.isFile()) {
        skipped++;
        continue;
      }
      const st = await lstat(full);
      if (
        !st.isFile() ||
        st.size > limits.maxFileBytes ||
        total + st.size > limits.maxTotalBytes ||
        files.length >= limits.maxFiles
      ) {
        skipped++;
        continue;
      }
      total += st.size;
      files.push({ path: relPath, content: await readFile(full, 'utf8') });
    }
  };
  await walk(base, '', 0);
  return { files, skipped };
}
