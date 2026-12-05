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
 * GET a la API desde el servidor de la web (páginas públicas, SSR). Sin caché: despublicar una
 * vacante la oculta en la siguiente petición. Reenvía la IP real con el secreto de borde para que
 * el rate limit de la API cuente por visitante y no por la IP de Vercel. 404 = null.
 */
async function getPublic<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S> | null> {
  const apiUrl = process.env.API_URL;
  if (!apiUrl) throw new CareersUnavailableError();
  const incoming = await headers();
  const forwarded = apiRequestHeaders(
    new Headers({ 'x-real-ip': incoming.get('x-real-ip') ?? '' }),
    {
      secret: process.env.EDGE_PROXY_SECRET,
      onVercel: process.env.VERCEL === '1',
    },
  );
  forwarded.delete('x-real-ip');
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
