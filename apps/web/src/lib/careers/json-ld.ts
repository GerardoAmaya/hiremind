import type { PublicJobDetail } from '@hiremind/shared';
import { careersPath } from '@/lib/api/careers';
import { siteUrl } from '@/lib/site';

/**
 * JobPosting (schema.org) para buscadores. Solo campos que la vacante pública ya muestra: nada de
 * datos internos ni inventados (sin ubicación ni salario, que la vacante no declara).
 * Se serializa escapando "<", ">" y "&" para que el texto nunca cierre el <script> ni abra HTML
 * (un bloque ld+json es datos: el navegador no lo ejecuta como JS).
 */
export function jobPostingJsonLd(
  detail: PublicJobDetail,
  env: Record<string, string | undefined> = process.env,
): string {
  const origin = siteUrl(env);
  const { organization, job } = detail;
  const data = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.title,
    description: job.description,
    datePosted: job.postedAt,
    directApply: true,
    url: new URL(careersPath(organization.slug, job.id), origin).toString(),
    hiringOrganization: {
      '@type': 'Organization',
      name: organization.name,
      sameAs: new URL(careersPath(organization.slug), origin).toString(),
    },
    ...(job.stack.length > 0 ? { skills: job.stack.join(', ') } : {}),
  };
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
