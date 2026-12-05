import { fetchCareersSitemap } from '@/lib/careers/server';
import { buildSitemapIndex, SITEMAP_HEADERS, sitemapIndexUrls } from '@/lib/careers/sitemap';
import { siteUrl } from '@/lib/site';

/**
 * Índice del sitemap (robots.txt apunta aquí): páginas fijas y una hoja por página del sitemap de
 * careers. Si la API no responde, el índice igual lista la primera hoja.
 */
export async function GET(): Promise<Response> {
  const origin = siteUrl();
  const first = await fetchCareersSitemap(0).catch(() => null);
  return new Response(buildSitemapIndex(sitemapIndexUrls(origin, first?.pageCount ?? 1)), {
    headers: SITEMAP_HEADERS,
  });
}
