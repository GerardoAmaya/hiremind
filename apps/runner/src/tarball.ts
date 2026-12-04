import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ARCHIVE_SEGMENT, isInside, resolveInside, UnsafePathError } from './fs-safe.js';

/**
 * F4.6 · Extracción segura del tarball de un repo (formato de `git archive`, el que sirve GitHub):
 * gzip -> tar ustar con cabeceras pax. Lector propio y mínimo, sin dependencias ni binarios del
 * host, que nunca crea nada que no sea un directorio o un archivo regular:
 * - tope de bytes descomprimidos (anti bomba gzip) y de archivos;
 * - se quita el directorio raíz (`owner-repo-sha7/`) y cada ruta pasa por resolveInside;
 * - symlinks y hardlinks NO se materializan (se cuentan como omitidos);
 * - dispositivos, FIFOs, tipos desconocidos o rutas fuera de la raíz invalidan el tarball entero;
 * - si la cabecera pax global trae el commit (`comment`, como en `git archive`), debe ser el pedido.
 */

export class ArchiveError extends Error {
  constructor(reason: string) {
    super(`archive_invalid: ${reason}`);
  }
}

export interface ArchiveLimits {
  maxExtractedBytes: number;
  maxFiles: number;
}

export interface ExtractOptions {
  /**
   * Reto propio nivel 2: solo se escriben las rutas (relativas a la raíz del repo) que cumplan el
   * filtro. Las demás se VALIDAN igual (tipo, ruta segura, topes) pero no se materializan.
   */
  include?: (relativePath: string) => boolean;
}

export interface ExtractResult {
  files: number;
  bytes: number;
  /** Symlinks y hardlinks omitidos. */
  skippedLinks: number;
  /** Commit de la cabecera pax global (`git archive`), si venía. */
  commit: string | null;
}

const BLOCK = 512;
const ARCHIVE_PATH_MAX = 1024;

function cString(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul === -1 ? slice.length : nul).toString('utf8');
}

function octal(buf: Buffer, start: number, length: number): number {
  // Codificación base-256 (archivos > 8 GB): nunca cabe en los topes, se rechaza.
  if (((buf[start] ?? 0) & 0x80) !== 0) throw new ArchiveError('number_encoding');
  const text = cString(buf, start, length).trim();
  if (text === '') return 0;
  if (!/^[0-7]+$/.test(text)) throw new ArchiveError('number_encoding');
  return parseInt(text, 8);
}

function checksumOk(header: Buffer): boolean {
  const expected = octal(header, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0);
  return sum === expected;
}

/** Registros pax `"<len> <clave>=<valor>\n"`. */
export function parsePax(data: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let pos = 0;
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos);
    if (space === -1) break;
    const len = Number(data.subarray(pos, space).toString('ascii'));
    if (!Number.isInteger(len) || len <= 0 || pos + len > data.length) {
      throw new ArchiveError('pax_record');
    }
    const record = data.subarray(space + 1, pos + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) out.set(record.slice(0, eq), record.slice(eq + 1));
    pos += len;
  }
  return out;
}

/** Quita el directorio raíz del tarball. `null` = la propia raíz. */
function stripRoot(name: string, root: { value: string | null }): string | null {
  const clean = name.replace(/\/+$/, '');
  const slash = clean.indexOf('/');
  const top = slash === -1 ? clean : clean.slice(0, slash);
  if (top === '' || top === '.' || top === '..') throw new UnsafePathError();
  if (root.value === null) root.value = top;
  else if (root.value !== top) throw new ArchiveError('multiple_roots');
  return slash === -1 ? null : clean.slice(slash + 1);
}

export async function extractRepoTarball(
  gz: Buffer,
  dest: string,
  limits: ArchiveLimits,
  expectedCommit?: string,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  let tar: Buffer;
  try {
    tar = gunzipSync(gz, { maxOutputLength: limits.maxExtractedBytes });
  } catch (err) {
    if (err instanceof RangeError) throw new ArchiveError('too_large');
    throw new ArchiveError('gzip');
  }
  await mkdir(dest, { recursive: true, mode: 0o755 });
  const realDest = await realpath(dest);
  const result: ExtractResult = { files: 0, bytes: 0, skippedLinks: 0, commit: null };
  const root = { value: null as string | null };
  let pax = new Map<string, string>();
  let longName: string | null = null;
  let offset = 0;

  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    if (!checksumOk(header)) throw new ArchiveError('checksum');
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] ?? 0);
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) throw new ArchiveError('truncated');
    const data = tar.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'g') {
      const comment = parsePax(data).get('comment');
      if (comment && /^[0-9a-f]{40}$/.test(comment)) result.commit = comment;
      continue;
    }
    if (type === 'x') {
      pax = parsePax(data);
      continue;
    }
    if (type === 'L') {
      longName = cString(data, 0, data.length);
      continue;
    }

    const magic = cString(header, 257, 6);
    const prefix = magic.startsWith('ustar') ? cString(header, 345, 155) : '';
    const rawName = cString(header, 0, 100);
    const name = pax.get('path') ?? longName ?? (prefix ? `${prefix}/${rawName}` : rawName);
    const mode = octal(header, 100, 8);
    pax = new Map();
    longName = null;
    if (name.length > ARCHIVE_PATH_MAX) throw new UnsafePathError();

    const rel = stripRoot(name, root);
    if (type === '1' || type === '2') {
      result.skippedLinks++;
      continue;
    }
    if (type !== '0' && type !== '\0' && type !== '7' && type !== '5') {
      throw new ArchiveError('special_entry');
    }
    if (rel === null) continue;
    const target = resolveInside(dest, rel, {
      segment: ARCHIVE_SEGMENT,
      maxLength: ARCHIVE_PATH_MAX,
    });
    const included = options.include?.(rel.replace(/\/+$/, '')) ?? true;
    if (type === '5') {
      if (included) await mkdir(target, { recursive: true, mode: 0o755 });
      continue;
    }
    if (!included) continue;
    result.files++;
    if (result.files > limits.maxFiles) throw new ArchiveError('too_many_files');
    result.bytes += size;
    const dir = path.dirname(target);
    await mkdir(dir, { recursive: true, mode: 0o755 });
    // Nunca se crean symlinks, pero se comprueba igual: el padre real debe seguir dentro.
    if (!isInside(realDest, await realpath(dir))) throw new UnsafePathError();
    const existing = await lstat(target).catch(() => null);
    if (existing) throw new ArchiveError('duplicate_entry');
    // Solo se conserva el bit de ejecución (mvnw, gradlew, scripts); nada de setuid ni permisos raros.
    await writeFile(target, data, { mode: (mode & 0o111) !== 0 ? 0o755 : 0o644, flag: 'wx' });
  }

  if (expectedCommit && result.commit !== null && result.commit !== expectedCommit) {
    throw new ArchiveError('commit_mismatch');
  }
  return result;
}
