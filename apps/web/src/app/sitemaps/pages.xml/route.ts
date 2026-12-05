import { buildUrlset, SITEMAP_HEADERS, staticEntries } from '@/lib/careers/sitemap';
import { siteUrl } from '@/lib/site';

// Hoja de páginas fijas e indexables (portada, login, privacidad).
export function GET(): Response {
  return new Response(buildUrlset(staticEntries(siteUrl())), { headers: SITEMAP_HEADERS });
}
