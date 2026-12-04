import { gunzipSync } from 'node:zlib';
import {
  ORG_REPO_MAX_EXTRACTED_BYTES,
  ORG_REPO_MAX_FILES,
} from '@hiremind/shared';

/**
 * Extracción segura del tarball de GitHub (`/repos/:o/:r/tarball/:sha`) EN MEMORIA: nunca se
 * escribe nada en disco. Lector ustar/pax mínimo y estricto:
 * - gzip con tope de bytes descomprimidos (anti bomba) y tope de cantidad de archivos;
 * - solo archivos regulares y directorios; enlaces simbólicos y duros se descartan (nunca se
 *   materializan, así no pueden apuntar fuera del repo); dispositivos, FIFOs y tipos desconocidos
 *   invalidan el snapshot;
 * - rutas absolutas, `..`, `.`, `\`, segmentos vacíos o caracteres de control lo invalidan;
 * - checksum de cada cabecera verificado.
 * GitHub envuelve todo en `<owner>-<repo>-<sha corto>/`: ese primer segmento se quita.
 */

export interface SnapshotEntry {
  /** Ruta relativa a la raíz del repo (sin el directorio envolvente de GitHub). */
  path: string;
  content: Buffer;
  executable: boolean;
}

export type SnapshotErrorCode = 'too_large' | 'too_many_files' | 'unsafe_entry' | 'corrupt';

export class SnapshotError extends Error {
  constructor(
    readonly code: SnapshotErrorCode,
    detail = '',
  ) {
    super(`snapshot_${code}${detail === '' ? '' : `: ${detail}`}`);
    this.name = 'SnapshotError';
  }
}

export interface ExtractLimits {
  maxFiles?: number;
  maxExtractedBytes?: number;
}

const BLOCK = 512;
/** Directorios que nunca forman parte del snapshot. */
const SKIPPED_ROOTS = new Set(['.git']);

/**
 * Ruta segura dentro del repo: relativa, sin `.`/`..`, sin `\`, sin segmentos vacíos ni caracteres
 * de control, largo acotado. Se usa al extraer y antes de subir el snapshot a otro repo.
 */
export function isSafeRepoPath(path: string): boolean {
  if (path.length === 0 || path.length > 400) return false;
  if (path.startsWith('/') || path.includes('\\')) return false;
  // eslint-disable-next-line no-control-regex -- se buscan justamente caracteres de control
  if (/[\x00-\x1f\x7f]/.test(path)) return false;
  return path.split('/').every((s) => s.length > 0 && s !== '.' && s !== '..' && s.length <= 255);
}

function readString(block: Buffer, offset: number, length: number): string {
  const slice = block.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

function readOctal(block: Buffer, offset: number, length: number): number {
  const text = readString(block, offset, length).trim();
  if (text === '') return 0;
  if (!/^[0-7]+$/.test(text)) throw new SnapshotError('corrupt', 'bad number');
  const value = parseInt(text, 8);
  if (!Number.isSafeInteger(value)) throw new SnapshotError('corrupt', 'bad number');
  return value;
}

function checksumOk(block: Buffer): boolean {
  const expected = readOctal(block, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) {
    sum += i >= 148 && i < 156 ? 0x20 : (block[i] ?? 0);
  }
  return sum === expected;
}

/** Registros pax `"<len> <clave>=<valor>\n"`: solo interesa `path`. */
function paxPath(data: Buffer): string | undefined {
  let offset = 0;
  let path: string | undefined;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) throw new SnapshotError('corrupt', 'bad pax record');
    const len = Number(data.subarray(offset, space).toString('ascii'));
    if (!Number.isInteger(len) || len <= 0 || offset + len > data.length) {
      throw new SnapshotError('corrupt', 'bad pax record');
    }
    const record = data.subarray(space + 1, offset + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0 && record.slice(0, eq) === 'path') path = record.slice(eq + 1);
    offset += len;
  }
  return path;
}

/** Quita el directorio envolvente de GitHub. null = la entrada es el propio directorio raíz. */
function stripRoot(raw: string): string | null {
  const name = raw.replace(/\/+$/, '');
  const slash = name.indexOf('/');
  if (slash === -1) return null;
  return name.slice(slash + 1);
}

export function extractTarball(gz: Buffer, limits: ExtractLimits = {}): SnapshotEntry[] {
  const maxFiles = limits.maxFiles ?? ORG_REPO_MAX_FILES;
  const maxBytes = limits.maxExtractedBytes ?? ORG_REPO_MAX_EXTRACTED_BYTES;
  let tar: Buffer;
  try {
    tar = gunzipSync(gz, { maxOutputLength: maxBytes });
  } catch (error) {
    if (error instanceof RangeError) throw new SnapshotError('too_large');
    throw new SnapshotError('corrupt', 'gzip');
  }
  const files: SnapshotEntry[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let pendingPath: string | undefined;
  let rootName: string | undefined;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    if (!checksumOk(header)) throw new SnapshotError('corrupt', 'checksum');
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] ?? 0);
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) throw new SnapshotError('corrupt', 'truncated');
    const data = tar.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'g') continue; // cabecera pax global (GitHub guarda ahí el SHA)
    if (type === 'x') {
      pendingPath = paxPath(data);
      continue;
    }
    if (type === 'L') {
      pendingPath = readString(data, 0, data.length);
      continue;
    }
    const prefix = readString(header, 345, 155);
    const shortName = readString(header, 0, 100);
    const rawName = pendingPath ?? (prefix === '' ? shortName : `${prefix}/${shortName}`);
    pendingPath = undefined;

    if (rawName.startsWith('/') || rawName.split('/').includes('..')) {
      throw new SnapshotError('unsafe_entry', 'path');
    }
    const top = rawName.split('/')[0] ?? '';
    rootName ??= top;
    if (top !== rootName) throw new SnapshotError('unsafe_entry', 'multiple roots');
    const path = stripRoot(rawName);

    if (type === '5') continue; // directorio
    if (type === '1' || type === '2') continue; // enlaces: se descartan, nunca se materializan
    if (type !== '0' && type !== '\0' && type !== '7') {
      throw new SnapshotError('unsafe_entry', 'type');
    }
    if (path === null || !isSafeRepoPath(path)) throw new SnapshotError('unsafe_entry', 'path');
    if (SKIPPED_ROOTS.has(path.split('/')[0] ?? '')) continue;
    if (seen.has(path)) throw new SnapshotError('unsafe_entry', 'duplicate');
    seen.add(path);
    if (files.length >= maxFiles) throw new SnapshotError('too_many_files');
    const mode = readOctal(header, 100, 8);
    files.push({ path, content: Buffer.from(data), executable: (mode & 0o111) !== 0 });
  }
  return files;
}
