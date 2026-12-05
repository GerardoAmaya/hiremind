import {
  LOGO_MAX_BYTES,
  LOGO_MAX_DIMENSION,
  LOGO_MIN_DIMENSION,
  type LogoMimeType,
} from '@hiremind/shared';
import { ApiError } from '../common/api-error.js';

/**
 * Logo de la página de empleos: solo PNG, JPEG o WebP estáticos, identificados por magic bytes
 * (el Content-Type del cliente debe coincidir, pero no decide nada). Nunca SVG: un SVG puede
 * llevar scripts. Además de validar, se reescribe el contenedor sin metadatos (EXIF, XMP, textos,
 * comentarios) y sin bytes extra después del final de la imagen (sin políglotas). Todo en TS puro,
 * sin dependencias nativas: los datos de píxeles se copian tal cual.
 */
export interface SanitizedLogo {
  bytes: Uint8Array;
  contentType: LogoMimeType;
  width: number;
  height: number;
}

const tooLarge = () => new ApiError(413, 'bad_request', 'The logo is too large');
const unsupported = () =>
  new ApiError(415, 'bad_request', 'The logo must be a PNG, JPEG or WebP image');
const invalid = (reason: string) =>
  new ApiError(422, 'validation_failed', `Invalid logo: ${reason}`);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + prefix.length) return false;
  return prefix.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

/** Tipo por magic bytes (o null si no es uno de los tres admitidos). */
export function sniffLogoType(bytes: Uint8Array): LogoMimeType | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (bytes.byteLength >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

// ---------- PNG ----------

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT']);
// Animación (APNG): se rechaza; un logo es estático.
const PNG_REJECT = new Set(['acTL', 'fcTL', 'fdAT']);

function sanitizePng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIend = false;
  let first = true;
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset);
    const type = ascii(bytes, offset + 4, 4);
    const end = offset + 12 + length;
    if (!/^[A-Za-z]{4}$/.test(type) || end > bytes.byteLength) throw invalid('corrupt PNG chunk');
    if (first) {
      if (type !== 'IHDR' || length !== 13) throw invalid('PNG must start with IHDR');
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      first = false;
    }
    if (PNG_REJECT.has(type)) throw invalid('animated images are not allowed');
    // Un chunk crítico desconocido (mayúscula inicial) no se puede quitar sin romper la imagen.
    const critical = (type.charCodeAt(0) & 0x20) === 0;
    if (critical && !PNG_KEEP.has(type)) throw invalid('unsupported PNG chunk');
    if (PNG_KEEP.has(type)) parts.push(bytes.subarray(offset, end));
    offset = end;
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }
  if (first || !sawIend) throw invalid('truncated PNG');
  // Lo que venga después de IEND (un ZIP, HTML...) se descarta.
  return { bytes: concat(parts), width, height };
}

// ---------- JPEG ----------

function sanitizeJpeg(bytes: Uint8Array) {
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let width = 0;
  let height = 0;
  while (offset + 4 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) throw invalid('corrupt JPEG marker');
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      // Relleno entre segmentos.
      offset += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      throw invalid('unexpected JPEG marker');
    }
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    const end = offset + 2 + length;
    if (length < 2 || end > bytes.byteLength) throw invalid('corrupt JPEG segment');
    const segment = bytes.subarray(offset, end);
    // SOF0..SOF15 (salvo DHT C4, JPG C8 y DAC CC): alto y ancho de la imagen.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 7) throw invalid('corrupt JPEG frame');
      height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
    }
    if (marker === 0xda) {
      // SOS: desde aquí van los datos comprimidos hasta EOI (FFD9). Lo que siga se descarta.
      let eoi = -1;
      for (let i = end; i + 1 < bytes.byteLength; i++) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
          eoi = i;
          break;
        }
      }
      if (eoi === -1) throw invalid('truncated JPEG');
      parts.push(bytes.subarray(offset, eoi + 2));
      if (width === 0 || height === 0) throw invalid('JPEG without frame header');
      return { bytes: concat(parts), width, height };
    }
    // Metadatos fuera: APP1..APP15 (EXIF, XMP, IPTC, Photoshop...) y COM. Se conservan APP0
    // (JFIF), APP2 solo con perfil ICC (color) y APP14 (Adobe: transformación de color).
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keepApp =
      marker === 0xe0 ||
      marker === 0xee ||
      (marker === 0xe2 && ascii(bytes, offset + 4, 12) === 'ICC_PROFILE\u0000');
    if (!(isApp && !keepApp) && marker !== 0xfe) parts.push(segment);
    offset = end;
  }
  throw invalid('truncated JPEG');
}

// ---------- WebP ----------

const WEBP_DROP = new Set(['EXIF', 'XMP ']);

function sanitizeWebp(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  const total = riffSize + 8;
  if (riffSize < 4 || total > bytes.byteLength) throw invalid('corrupt WebP header');
  const chunks: Uint8Array[] = [];
  let offset = 12;
  let width = 0;
  let height = 0;
  let vp8xIndex = -1;
  let sawImage = false;
  while (offset + 8 <= total) {
    const type = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const padded = size + (size % 2);
    const end = offset + 8 + padded;
    if (end > total) throw invalid('corrupt WebP chunk');
    const data = offset + 8;
    if (type === 'ANIM' || type === 'ANMF') throw invalid('animated images are not allowed');
    if (type === 'VP8X') {
      if (size < 10) throw invalid('corrupt WebP VP8X');
      const flags = bytes[data] ?? 0;
      if ((flags & 0x02) !== 0) throw invalid('animated images are not allowed');
      width =
        1 +
        ((bytes[data + 4] ?? 0) | ((bytes[data + 5] ?? 0) << 8) | ((bytes[data + 6] ?? 0) << 16));
      height =
        1 +
        ((bytes[data + 7] ?? 0) | ((bytes[data + 8] ?? 0) << 8) | ((bytes[data + 9] ?? 0) << 16));
      vp8xIndex = chunks.length;
    } else if (type === 'VP8 ') {
      // Frame tag de 3 bytes y código de inicio 9d 01 2a; después 14 bits de ancho y de alto.
      if (size < 10 || !startsWith(bytes, [0x9d, 0x01, 0x2a], data + 3)) {
        throw invalid('corrupt WebP VP8');
      }
      sawImage = true;
      if (vp8xIndex === -1) {
        width = view.getUint16(data + 6, true) & 0x3fff;
        height = view.getUint16(data + 8, true) & 0x3fff;
      }
    } else if (type === 'VP8L') {
      if (size < 5 || bytes[data] !== 0x2f) throw invalid('corrupt WebP VP8L');
      sawImage = true;
      if (vp8xIndex === -1) {
        const bits = view.getUint32(data + 1, true);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
    } else if (!['ALPH', 'ICCP', ...WEBP_DROP].includes(type)) {
      throw invalid('unsupported WebP chunk');
    }
    if (!WEBP_DROP.has(type)) chunks.push(Uint8Array.from(bytes.subarray(offset, end)));
    offset = end;
  }
  if (!sawImage) throw invalid('WebP without image data');
  if (vp8xIndex !== -1) {
    // Sin EXIF ni XMP: se apagan sus banderas en VP8X (bit 3 EXIF, bit 2 XMP).
    const vp8x = chunks[vp8xIndex];
    if (vp8x !== undefined) vp8x[8] = (vp8x[8] ?? 0) & ~0x0c;
  }
  const body = concat(chunks);
  const out = new Uint8Array(12 + body.byteLength);
  out.set(bytes.subarray(0, 12), 0);
  new DataView(out.buffer).setUint32(4, 4 + body.byteLength, true);
  out.set(body, 12);
  return { bytes: out, width, height };
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/**
 * Valida y limpia un logo. `declaredType` es el Content-Type de la parte multipart: debe ser uno
 * de los admitidos y coincidir con los magic bytes. 413 si pasa de 1 MB, 415 si no es un tipo
 * admitido y 422 si está corrupto, es animado o sus dimensiones salen del rango.
 */
export function sanitizeLogo(input: Uint8Array, declaredType: string): SanitizedLogo {
  if (input.byteLength > LOGO_MAX_BYTES) throw tooLarge();
  if (input.byteLength === 0) throw invalid('empty file');
  const sniffed = sniffLogoType(input);
  if (sniffed === null || sniffed !== declaredType) throw unsupported();
  const result =
    sniffed === 'image/png'
      ? sanitizePng(input)
      : sniffed === 'image/jpeg'
        ? sanitizeJpeg(input)
        : sanitizeWebp(input);
  const { width, height } = result;
  if (
    width < LOGO_MIN_DIMENSION ||
    height < LOGO_MIN_DIMENSION ||
    width > LOGO_MAX_DIMENSION ||
    height > LOGO_MAX_DIMENSION
  ) {
    throw invalid(
      `dimensions must be between ${String(LOGO_MIN_DIMENSION)} and ${String(LOGO_MAX_DIMENSION)} px`,
    );
  }
  return { bytes: result.bytes, contentType: sniffed, width, height };
}
