import { inflateRawSync } from 'node:zlib';
import { CASE_EVIDENCE_MAX_BYTES, type CaseEvidenceSignals } from '@hiremind/shared';
import { ApiError } from '../../common/api-error.js';

/**
 * Lectura segura del Excel de trabajo del candidato (F4.5b). Un `.xlsx` es un zip de XML: aquí se
 * lee su directorio central SIN descomprimir nada, se rechaza todo lo peligroso (macros, zip bomb,
 * rutas con `..`, ZIP64, cifrado) y solo después se inflan, con tope de salida, las partes que dan
 * señales de método. Nada se ejecuta y no se usa un parser XML (sin XXE): solo se cuentan
 * etiquetas. El contenido nunca se devuelve al cliente.
 */

export const EVIDENCE_LIMITS = {
  maxBytes: CASE_EVIDENCE_MAX_BYTES,
  maxEntries: 1_000,
  /** Suma de tamaños descomprimidos declarados. */
  maxTotalUncompressed: 60 * 1024 * 1024,
  maxEntryUncompressed: 30 * 1024 * 1024,
  /** Relación máxima descomprimido/comprimido de una entrada grande. */
  maxRatio: 120,
  /** Por debajo de este tamaño la relación no importa (XML repetitivo comprime mucho). */
  ratioFloorBytes: 256 * 1024,
  maxNameLength: 255,
} as const;

const unsupported = (reason: string) =>
  new ApiError(415, 'bad_request', `The evidence must be a valid .xlsx workbook (${reason})`);
const tooLarge = () => new ApiError(413, 'bad_request', 'The evidence file is too large');

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/** true si el nombre es una ruta relativa segura dentro del paquete. */
export function isSafeEntryName(name: string): boolean {
  if (name.length === 0 || name.length > EVIDENCE_LIMITS.maxNameLength) return false;
  if (name.includes('\\') || name.includes('\0') || name.startsWith('/')) return false;
  if (/^[A-Za-z]:/.test(name)) return false;
  return name.split('/').every((part) => part !== '..' && part !== '.');
}

/** Lee el directorio central y valida estructura y límites, sin inflar nada. */
export function readZipDirectory(buf: Buffer): ZipEntry[] {
  if (buf.length < 22) throw unsupported('not a zip file');
  if (buf.readUInt32LE(0) !== SIG_LOCAL) throw unsupported('not a zip file');
  // El fin del directorio central está en los últimos 22 + 65535 bytes (comentario máximo).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw unsupported('zip directory not found');
  const count = buf.readUInt16LE(eocd + 10);
  const size = buf.readUInt32LE(eocd + 12);
  const offset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    throw unsupported('zip64 is not supported');
  }
  if (count > EVIDENCE_LIMITS.maxEntries) throw unsupported('too many entries');
  if (offset + size > eocd) throw unsupported('corrupt zip directory');

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let total = 0;
  let p = offset;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== SIG_CENTRAL)
      throw unsupported('corrupt zip directory');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const uncompressedSize = buf.readUInt32LE(p + 24);
    const nameLength = buf.readUInt16LE(p + 28);
    const extraLength = buf.readUInt16LE(p + 30);
    const commentLength = buf.readUInt16LE(p + 32);
    const localHeaderOffset = buf.readUInt32LE(p + 42);
    if (p + 46 + nameLength > eocd) throw unsupported('corrupt zip directory');
    const name = buf.toString('utf8', p + 46, p + 46 + nameLength);
    p += 46 + nameLength + extraLength + commentLength;

    if (!isSafeEntryName(name)) throw unsupported('unsafe entry path');
    if (names.has(name)) throw unsupported('duplicated entry');
    names.add(name);
    if ((flags & 0x1) !== 0) throw unsupported('encrypted entries are not allowed');
    if (method !== 0 && method !== 8) throw unsupported('unsupported compression');
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw unsupported('zip64 is not supported');
    }
    if (localHeaderOffset + 30 > offset) throw unsupported('corrupt zip entry');
    if (uncompressedSize > EVIDENCE_LIMITS.maxEntryUncompressed)
      throw unsupported('entry too large');
    if (
      uncompressedSize > EVIDENCE_LIMITS.ratioFloorBytes &&
      uncompressedSize / Math.max(1, compressedSize) > EVIDENCE_LIMITS.maxRatio
    ) {
      throw unsupported('suspicious compression ratio');
    }
    total += uncompressedSize;
    if (total > EVIDENCE_LIMITS.maxTotalUncompressed)
      throw unsupported('uncompressed size too large');
    entries.push({ name, method, flags, compressedSize, uncompressedSize, localHeaderOffset });
  }
  return entries;
}

/** Infla una entrada con tope de salida = tamaño declarado (una entrada que miente falla). */
export function readZipEntry(buf: Buffer, entry: ZipEntry): Buffer {
  const p = entry.localHeaderOffset;
  if (buf.readUInt32LE(p) !== SIG_LOCAL) throw unsupported('corrupt zip entry');
  const nameLength = buf.readUInt16LE(p + 26);
  const extraLength = buf.readUInt16LE(p + 28);
  const start = p + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > buf.length) throw unsupported('corrupt zip entry');
  const data = buf.subarray(start, end);
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) throw unsupported('corrupt zip entry');
    return Buffer.from(data);
  }
  try {
    const out = inflateRawSync(data, { maxOutputLength: Math.max(1, entry.uncompressedSize) });
    if (out.length !== entry.uncompressedSize) throw new Error('size mismatch');
    return out;
  } catch {
    throw unsupported('corrupt zip entry');
  }
}

/** Cuenta celdas con fórmula y celdas con valor en el XML de una hoja (sin parser XML). */
export function countCells(sheetXml: string): { formulas: number; values: number } {
  let formulas = 0;
  let values = 0;
  const cell = /<c\b[^>]*?(?:\/>|>([\s\S]*?)<\/c>)/g;
  for (let m = cell.exec(sheetXml); m !== null; m = cell.exec(sheetXml)) {
    const inner = m[1] ?? '';
    if (/<f\b/.test(inner)) formulas += 1;
    else if (/<v>|<is>/.test(inner)) values += 1;
  }
  return { formulas, values };
}

/**
 * Valida el archivo subido y extrae las señales de método. Lanza 413/415 controlados; nunca
 * devuelve ni registra el contenido.
 */
export function inspectEvidence(bytes: Uint8Array, fileName: string): CaseEvidenceSignals {
  if (bytes.byteLength > EVIDENCE_LIMITS.maxBytes) throw tooLarge();
  // Solo .xlsx: un .xlsm (o cualquier otra extensión) se rechaza aunque el contenido parezca bueno.
  if (!/\.xlsx$/i.test(fileName)) throw unsupported('only .xlsx files are accepted');
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = readZipDirectory(buf);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const contentTypes = byName.get('[Content_Types].xml');
  if (contentTypes === undefined || !byName.has('xl/workbook.xml')) {
    throw unsupported('missing workbook parts');
  }
  const types = readZipEntry(buf, contentTypes).toString('utf8');
  if (
    entries.some((e) => /vbaProject\.bin$/i.test(e.name) || /^xl\/activeX\//i.test(e.name)) ||
    /macroEnabled|vbaProject|ms-office\.activeX/i.test(types)
  ) {
    throw unsupported('macro-enabled workbooks are not allowed');
  }

  let formulaCells = 0;
  let valueCells = 0;
  const sheets = entries.filter((e) => /^xl\/worksheets\/[^/]+\.xml$/.test(e.name));
  for (const sheet of sheets) {
    const counts = countCells(readZipEntry(buf, sheet).toString('utf8'));
    formulaCells += counts.formulas;
    valueCells += counts.values;
  }
  const countOf = (re: RegExp) => entries.filter((e) => re.test(e.name)).length;
  const cells = formulaCells + valueCells;
  return {
    sheetCount: sheets.length,
    formulaCells,
    valueCells,
    formulaRatio: cells === 0 ? 0 : Math.round((formulaCells / cells) * 1000) / 1000,
    pivotTables: countOf(/^xl\/pivotTables\/[^/]+\.xml$/),
    tables: countOf(/^xl\/tables\/[^/]+\.xml$/),
    externalLinks: countOf(/^xl\/externalLinks\/[^/]+\.xml$/),
  };
}
