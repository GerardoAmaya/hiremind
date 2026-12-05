import { OG_SIZE } from '@/lib/careers/og';
import { renderJobOgImage } from '@/lib/careers/og-routes';

// Tarjeta para compartir un puesto (LinkedIn, WhatsApp, X). Por petición: despublicar la oculta.
export const alt = 'HireMind AI careers';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default async function Image({
  params,
}: {
  params: Promise<{ orgSlug: string; jobId: string }>;
}) {
  const { orgSlug, jobId } = await params;
  return renderJobOgImage(orgSlug, jobId);
}
