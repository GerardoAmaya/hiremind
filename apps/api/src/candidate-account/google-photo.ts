import type { ReadableStream, ReadableStreamReadResult } from 'node:stream/web';
import { Inject, Injectable } from '@nestjs/common';
import {
  CANDIDATE_PHOTO_MAX_BYTES,
  CANDIDATE_PHOTO_SIZE,
  candidatePhotoMimeTypeSchema,
  type CandidatePhotoMimeType,
} from '@hiremind/shared';
import { ApiError } from '../common/api-error.js';

/**
 * "Usar mi foto de Google". La URL sale del claim `picture` del id_token ya verificado (firmado por
 * Google), no de un formulario; aun así se trata como dato no confiable (OWASP SSRF):
 *  - al guardarla: solo https, host EXACTO en lista blanca, sin credenciales ni puerto, con tope;
 *  - al descargarla: se vuelve a validar, sin seguir redirecciones, con timeout corto, tope de
 *    bytes (leído en streaming) y Content-Type de imagen admitido. Ninguna otra URL se visita.
 */

/**
 * Hosts admitidos. Google sirve las fotos de perfil del id_token desde lh3.googleusercontent.com;
 * otros subdominios de googleusercontent.com no están documentados para esto y se rechazan.
 */
export const GOOGLE_PICTURE_HOSTS: ReadonlySet<string> = new Set(['lh3.googleusercontent.com']);
export const GOOGLE_PICTURE_URL_MAX = 2048;
const FETCH_TIMEOUT_MS = 5_000;

/** Fallo controlado al descargar la foto de Google (sin la URL ni datos de la persona). */
export class GooglePhotoError extends Error {
  constructor(readonly reason: string) {
    super(`Google photo fetch failed: ${reason}`);
    this.name = 'GooglePhotoError';
  }
}

/**
 * Normaliza y valida el `picture` del id_token. Devuelve la URL lista para guardar o null si no
 * cumple la lista blanca. Si trae el sufijo de tamaño de Google (`=s96-c`), pide 512 px para que el
 * recorte a 256 px quede nítido (solo cambia el sufijo de la ruta del mismo host).
 */
export function safeGooglePictureUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > GOOGLE_PICTURE_URL_MAX) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '' || url.port !== '') return null;
  if (!GOOGLE_PICTURE_HOSTS.has(url.hostname)) return null;
  url.hash = '';
  url.pathname = url.pathname.replace(/=s\d{1,4}(-c)?$/, `=s${String(CANDIDATE_PHOTO_SIZE * 2)}-c`);
  const value = url.toString();
  return value.length <= GOOGLE_PICTURE_URL_MAX ? value : null;
}

/** Función fetch inyectable (los tests pasan una falsa, sin red). */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
export const GOOGLE_PHOTO_FETCH = Symbol('GOOGLE_PHOTO_FETCH');

/** Lee el cuerpo en streaming y corta en cuanto pasa del tope (no confía en Content-Length). */
async function readCapped(response: Response, max: number): Promise<Uint8Array> {
  const body = response.body;
  if (body === null) throw new GooglePhotoError('empty_body');
  // Los tipos de Node dejan el cuerpo como ReadableStream<any>: se fija a bytes.
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk: ReadableStreamReadResult<Uint8Array> = await reader.read();
    if (chunk.done) break;
    const value = chunk.value;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new GooglePhotoError('too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

@Injectable()
export class GooglePhotoFetcher {
  constructor(@Inject(GOOGLE_PHOTO_FETCH) private readonly fetchFn: FetchLike) {}

  /** Descarga la foto (una vez, por pedido explícito de la persona). Lanza GooglePhotoError. */
  async fetch(
    storedUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: CandidatePhotoMimeType }> {
    // Se revalida aunque venga de la base: una fila vieja o editada a mano no abre un SSRF.
    const url = safeGooglePictureUrl(storedUrl);
    if (url === null) throw new GooglePhotoError('url_not_allowed');
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'GET',
        // Ninguna redirección se sigue: una 3xx (aunque apunte a Google) es un fallo.
        redirect: 'manual',
        headers: { accept: 'image/webp,image/png,image/jpeg' },
        credentials: 'omit',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new GooglePhotoError('request_failed');
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      throw new GooglePhotoError('redirect');
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      throw new GooglePhotoError(`status_${String(response.status)}`);
    }
    const declared = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    const contentType = candidatePhotoMimeTypeSchema.safeParse(declared);
    if (!contentType.success) {
      await response.body?.cancel().catch(() => undefined);
      throw new GooglePhotoError('content_type');
    }
    const length = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(length) && length > CANDIDATE_PHOTO_MAX_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new GooglePhotoError('too_large');
    }
    let bytes: Uint8Array;
    try {
      bytes = await readCapped(response, CANDIDATE_PHOTO_MAX_BYTES);
    } catch (error) {
      if (error instanceof GooglePhotoError) throw error;
      throw new GooglePhotoError('read_failed');
    }
    return { bytes, contentType: contentType.data };
  }
}

/** Respuesta al cliente cuando Google no entrega la foto (sin el motivo técnico). */
export const googlePhotoUnavailable = () =>
  new ApiError(502, 'internal', 'Could not get your Google photo, try again later');
