import { OG_SIZE } from '@/lib/careers/og';
import { renderOrgOgImage } from '@/lib/careers/og-routes';

// Misma tarjeta que opengraph-image para twitter:image (summary_large_image).
export const alt = 'HireMind AI careers';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  return renderOrgOgImage(orgSlug);
}
