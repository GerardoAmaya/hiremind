// Solo servidor (usa next/headers y variables sin NEXT_PUBLIC).
import { headers } from 'next/headers';
import { cache } from 'react';
import {
  careersSitemapPageSchema,
  orgSlugParamSchema,
  publicCareersPageSchema,
  type CareersSitemapPage,
  publicJobDetailSchema,
  type PublicCareersPage,
  type PublicJobDetail,
} from '@hiremind/shared';
import { z } from 'zod';
import { apiRequestHeaders } from '@/lib/edge-headers';

const TIMEOUT_MS = 4000;

export class CareersUnavailableError extends Error {
  constructor() {
    super('Careers API unavailable');
    this.name = 'CareersUnavailableError';
  }
}

/**
 * Cabeceras para llamar a la API desde el servidor de la web: solo la IP real del visitante con el
 * secreto de borde (en Vercel), para que el rate limit de la API cuente por visitante y no por la
 * IP de salida de Vercel. Nada más del navegador se reenvía (ni cookies ni x-hm-* del cliente).
 */
export function forwardedApiHeaders(
  realIp: string | null,
  env: Record<string, string | undefined> = process.env,
): Headers {
  const forwarded = apiRequestHeaders(new Headers({ 'x-real-ip': realIp ?? '' }), {
    secret: env.EDGE_PROXY_SECRET,
    onVercel: env.VERCEL === '1',
  });
  forwarded.delete('x-real-ip');
  return forwarded;
}

/** forwardedApiHeaders con la IP de la petición en curso. */
export async function visitorApiHeaders(): Promise<Headers> {
  return forwardedApiHeaders((await headers()).get('x-real-ip'));
}

/**
 * GET a la API desde el servidor de la web (páginas públicas, SSR). Sin caché: despublicar una
 * vacante la oculta en la siguiente petición. Cuenta en el rate limit del visitante (ver
 * forwardedApiHeaders). 404 = null.
 */
async function getPublic<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S> | null> {
  const apiUrl = process.env.API_URL;
  if (!apiUrl) throw new CareersUnavailableError();
  const forwarded = await visitorApiHeaders();
  forwarded.set('Accept', 'application/json');
  let response: Response;
  try {
    response = await fetch(`${apiUrl.replace(/\/+$/, '')}/v1${path}`, {
      headers: forwarded,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new CareersUnavailableError();
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new CareersUnavailableError();
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new CareersUnavailableError();
  return parsed.data;
}

const uuid = z.uuid();

/** Página de la empresa. Un slug con formato inválido ni siquiera llega a la API. */
// cache(): generateMetadata y la página comparten una sola petición a la API por render.
export const fetchCareersPage = cache((slug: string): Promise<PublicCareersPage | null> => {
  if (!orgSlugParamSchema.safeParse(slug).success) return Promise.resolve(null);
  return getPublic(`/careers/${slug}`, publicCareersPageSchema);
});

export const fetchPublicJob = cache(
  (slug: string, jobId: string): Promise<PublicJobDetail | null> => {
    if (!orgSlugParamSchema.safeParse(slug).success || !uuid.safeParse(jobId).success) {
      return Promise.resolve(null);
    }
    return getPublic(`/careers/${slug}/jobs/${jobId}`, publicJobDetailSchema);
  },
);

/** Hoja del sitemap de careers (solo lo público). Página fuera de rango: hoja vacía. */
export async function fetchCareersSitemap(page: number): Promise<CareersSitemapPage> {
  if (!Number.isInteger(page) || page < 0 || page > 10_000) {
    return { page: 0, pageCount: 0, orgs: [], jobs: [] };
  }
  const result = await getPublic(`/careers-sitemap?page=${String(page)}`, careersSitemapPageSchema);
  return result ?? { page, pageCount: 0, orgs: [], jobs: [] };
}
