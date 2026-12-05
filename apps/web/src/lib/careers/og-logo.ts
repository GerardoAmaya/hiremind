import { LOGO_MAX_BYTES, logoMimeTypeSchema, orgSlugParamSchema } from '@hiremind/shared';
import { logoPath } from './posting';

export interface LogoFetchOptions {
  /** Cabeceras para la API (forwardedApiHeaders): cuenta en el rate limit del visitante. */
  readonly headers: Headers;
  readonly apiUrl?: string | undefined;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Logo como data URL para Satori, leído de NUESTRA API (API_URL del servidor, nunca una URL del
 * usuario), con el slug y la versión validados, el tipo en lista blanca y el tamaño acotado. La
 * petición lleva la IP del visitante con el secreto de borde, como la página que la originó: así no
 * comparte un solo cubo del rate limit con todas las tarjetas. Sin logo o con error: null.
 */
export async function logoDataUrl(
  slug: string,
  version: string | null,
  { headers, apiUrl = process.env.API_URL, fetchImpl = fetch }: LogoFetchOptions,
): Promise<string | null> {
  const path = logoPath(slug, version);
  if (!apiUrl || path === null || !orgSlugParamSchema.safeParse(slug).success) return null;
  try {
    const response = await fetchImpl(`${apiUrl.replace(/\/+$/, '')}${path.replace(/^\/api/, '')}`, {
      headers,
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const type = logoMimeTypeSchema.safeParse(response.headers.get('content-type'));
    if (!type.success) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > LOGO_MAX_BYTES) return null;
    return `data:${type.data};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}
