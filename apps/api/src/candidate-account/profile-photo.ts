import {
  CANDIDATE_PHOTO_MAX_BYTES,
  CANDIDATE_PHOTO_MAX_DIMENSION,
  CANDIDATE_PHOTO_MAX_PIXELS,
  CANDIDATE_PHOTO_MIN_DIMENSION,
  CANDIDATE_PHOTO_SIZE,
  type CandidatePhotoMimeType,
} from '@hiremind/shared';
import sharp, { type Metadata, type SharpOptions } from 'sharp';
import { ApiError } from '../common/api-error.js';
import { sniffLogoType } from '../careers/logo-image.js';

/**
 * Foto de perfil de la cuenta de candidato. El servidor es la fuente de verdad: identifica el tipo
 * por magic bytes (JPEG, PNG o WebP; el Content-Type declarado debe coincidir), lee solo la
 * cabecera para validar dimensiones antes de decodificar (anti bomba de descompresión), decodifica
 * solo el primer cuadro (nunca animaciones), orienta según EXIF, recorta al centro en cuadrado,
 * reduce a 256 px y reescribe en WebP. La salida de sharp no lleva metadatos (EXIF, GPS, XMP, ICC,
 * comentarios): todo lo que traía el archivo original se descarta.
 */

// Solo se decodifican los tres formatos admitidos: cualquier otro cargador de libvips (SVG, PDF,
// TIFF, HEIF, GIF...) queda bloqueado en todo el proceso (defensa en profundidad, además del
// sniff por magic bytes). Sin caché de operaciones y con pocos hilos: la API corre con 512 MiB.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer'],
});
sharp.cache(false);
sharp.concurrency(2);

const SHARP_FORMATS: Record<CandidatePhotoMimeType, string> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Tiempo máximo de procesamiento de una foto (segundos de CPU de libvips). */
const PROCESS_TIMEOUT_SECONDS = 10;
/** Fotos procesándose a la vez en esta instancia; las demás esperan su turno. */
const MAX_PARALLEL = 2;

const tooLarge = () => new ApiError(413, 'bad_request', 'The photo is too large');
const unsupported = () =>
  new ApiError(415, 'bad_request', 'The photo must be a JPEG, PNG or WebP image');
const invalid = (reason: string) =>
  new ApiError(422, 'validation_failed', `Invalid photo: ${reason}`);

/** Tipo por magic bytes (mismo detector que el logo de la marca). */
export function sniffPhotoType(bytes: Uint8Array): CandidatePhotoMimeType | null {
  return sniffLogoType(bytes);
}

/**
 * Semáforo simple: a lo sumo `max` tareas a la vez. El que libera entrega su lugar directo al
 * siguiente en la fila (sin bajar el contador), así nadie que llegue en ese hueco se cuela.
 */
export function createSlotLimiter(max: number): <T>(run: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (running >= max) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      running += 1;
    }
    try {
      return await run();
    } finally {
      const next = waiting.shift();
      if (next === undefined) running -= 1;
      else next();
    }
  };
}

// Limita la memoria pico (cada decodificación puede pedir decenas de MB).
const withSlot = createSlotLimiter(MAX_PARALLEL);

const inputOptions = {
  // Rechaza una imagen cuyo ancho x alto declarado pase del tope antes de reservar memoria.
  limitInputPixels: CANDIDATE_PHOTO_MAX_PIXELS,
  // Solo el primer cuadro de un WebP o PNG animado.
  animated: false,
  pages: 1,
  page: 0,
  failOn: 'error',
  sequentialRead: true,
} as const satisfies SharpOptions;

/**
 * Valida y procesa la foto. `declaredType` (el Content-Type de la parte multipart o de la respuesta
 * de Google) debe ser uno de los admitidos y coincidir con los magic bytes. Devuelve el WebP
 * cuadrado de 256 px. 413 si pasa de 5 MB, 415 si el tipo no es admitido, 422 si está corrupta o
 * sus dimensiones salen del rango.
 */
export async function processProfilePhoto(
  input: Uint8Array,
  declaredType: string,
): Promise<Uint8Array> {
  if (input.byteLength > CANDIDATE_PHOTO_MAX_BYTES) throw tooLarge();
  if (input.byteLength === 0) throw invalid('empty file');
  const sniffed = sniffPhotoType(input);
  if (sniffed === null || sniffed !== declaredType) throw unsupported();

  return withSlot(async () => {
    let meta: Metadata;
    try {
      // metadata() lee solo la cabecera: aún no se decodifica ningún píxel.
      meta = await sharp(input, inputOptions).metadata();
    } catch {
      throw invalid('the image could not be read');
    }
    if (meta.format !== SHARP_FORMATS[sniffed]) throw unsupported();
    const width = meta.autoOrient.width;
    const height = meta.autoOrient.height;
    if (
      width < CANDIDATE_PHOTO_MIN_DIMENSION ||
      height < CANDIDATE_PHOTO_MIN_DIMENSION ||
      width > CANDIDATE_PHOTO_MAX_DIMENSION ||
      height > CANDIDATE_PHOTO_MAX_DIMENSION ||
      width * height > CANDIDATE_PHOTO_MAX_PIXELS
    ) {
      throw invalid(
        `dimensions must be between ${String(CANDIDATE_PHOTO_MIN_DIMENSION)} and ${String(CANDIDATE_PHOTO_MAX_DIMENSION)} px`,
      );
    }
    try {
      const output = await sharp(input, { ...inputOptions, autoOrient: true })
        .timeout({ seconds: PROCESS_TIMEOUT_SECONDS })
        .resize(CANDIDATE_PHOTO_SIZE, CANDIDATE_PHOTO_SIZE, { fit: 'cover', position: 'centre' })
        .toColourspace('srgb')
        // Sin keepMetadata/withExif: sharp no copia ningún metadato a la salida.
        .webp({ quality: 82, effort: 4, smartSubsample: true })
        .toBuffer();
      return new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
    } catch {
      throw invalid('the image could not be processed');
    }
  });
}
