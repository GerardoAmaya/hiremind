import { CareersUnavailableError, fetchCareersSitemap } from '@/lib/careers/server';
import {
  buildUrlset,
  careersEntries,
  parseSitemapPage,
  SITEMAP_HEADERS,
} from '@/lib/careers/sitemap';
import { siteUrl } from '@/lib/site';

/**
 * Hoja N del sitemap de careers (/sitemaps/careers/N.xml): solo empresas activas y vacantes
 * publicadas Y abiertas (lo decide la API). Formato inválido: 404; API caída: 503 (el buscador
 * reintenta más tarde en vez de olvidar las URLs).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ page: string }> },
): Promise<Response> {
  const page = parseSitemapPage((await params).page);
  if (page === null) return new Response('Not found', { status: 404 });
  try {
    const sheet = await fetchCareersSitemap(page);
    return new Response(buildUrlset(careersEntries(sheet, siteUrl())), {
      headers: SITEMAP_HEADERS,
    });
  } catch (error) {
    if (error instanceof CareersUnavailableError) {
      return new Response('Unavailable', { status: 503, headers: { 'Retry-After': '600' } });
    }
    throw error;
  }
}
