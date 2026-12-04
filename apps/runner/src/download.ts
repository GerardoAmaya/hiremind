/**
 * Descarga de URLs firmadas (R2) con tope de tamaño y de tiempo. Sin redirecciones: una URL
 * firmada nunca redirige, y seguirlas abriría la puerta a destinos no esperados.
 */

export class DownloadError extends Error {
  constructor(reason: string) {
    super(`download_failed: ${reason}`);
  }
}

export interface DownloadOptions {
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export async function downloadCapped(url: string, options: DownloadOptions): Promise<Buffer> {
  const signals = [AbortSignal.timeout(options.timeoutMs)];
  if (options.signal) signals.push(options.signal);
  const doFetch = options.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, { redirect: 'error', signal: AbortSignal.any(signals) });
  } catch {
    throw new DownloadError('network');
  }
  if (!res.ok) throw new DownloadError(`status ${res.status}`);
  return readBodyCapped(res, options.maxBytes);
}

/** Lee el cuerpo de una respuesta ya validada, cortando al pasar de `maxBytes`. */
export async function readBodyCapped(res: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new DownloadError('too_large');
  if (!res.body) throw new DownloadError('empty');

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    // Los tipos de Node dejan el cuerpo como ReadableStream<any>; sus trozos son Uint8Array.
    for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new DownloadError('too_large');
      chunks.push(chunk);
    }
  } catch (err) {
    if (err instanceof DownloadError) throw err;
    throw new DownloadError('stream');
  }
  return Buffer.concat(chunks);
}
