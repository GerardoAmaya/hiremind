import { ogRouteResponse, renderJobOgImage } from '@/lib/careers/og-routes';

/**
 * Tarjeta para compartir un puesto (/careers/:slug/:jobId/og/:locale) en LinkedIn, WhatsApp o X.
 * La enlaza generateMetadata como og:image y twitter:image. Caché corta en el CDN
 * (OG_CACHE_CONTROL): despublicar la quita en minutos.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ orgSlug: string; jobId: string; locale: string }> },
): Promise<Response> {
  const { orgSlug, jobId, locale } = await params;
  return ogRouteResponse(locale, (lang) => renderJobOgImage(orgSlug, jobId, lang));
}
