import { ogRouteResponse, renderOrgOgImage } from '@/lib/careers/og-routes';

/**
 * Tarjeta para compartir la página de empleos de una empresa (/careers/:slug/og/:locale). La
 * enlaza generateMetadata como og:image y twitter:image. Caché corta en el CDN (OG_CACHE_CONTROL).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ orgSlug: string; locale: string }> },
): Promise<Response> {
  const { orgSlug, locale } = await params;
  return ogRouteResponse(locale, (lang) => renderOrgOgImage(orgSlug, lang));
}
