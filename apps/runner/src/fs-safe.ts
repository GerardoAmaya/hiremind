import { cp, lstat, mkdir, realpath, unlink, writeFile } from 'node:fs/promises';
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

/** Resuelve `rel` dentro de `root` o lanza UnsafePathError. No toca el disco. */
export function resolveInside(root: string, rel: string): string {
  if (rel.length === 0 || rel.length > 200 || rel.includes('\0') || rel.includes('\\')) {
    throw new UnsafePathError();
  }
  if (path.isAbsolute(rel) || rel.startsWith('/')) throw new UnsafePathError();
  const segments = rel.split('/');
  for (const s of segments) {
    if (s === '' || s === '.' || s === '..' || !SEGMENT.test(s)) throw new UnsafePathError();
  }
  const base = path.resolve(root);
  const target = path.resolve(base, ...segments);
  if (!target.startsWith(base + path.sep)) throw new UnsafePathError();
  return target;
}

function isInside(base: string, candidate: string): boolean {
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
