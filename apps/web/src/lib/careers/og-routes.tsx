// Solo servidor: contenido de las imágenes OpenGraph de la página de empleos.
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import type { ImageResponse } from 'next/og';
import type { Locale } from '@hiremind/shared';
import { isLocale } from '@/i18n/locale';
import { careersOgImage, OG_SIZE } from './og';
import { logoDataUrl } from './og-logo';
import { formatLocation, formatSalaryRange } from './posting';
import { fetchCareersPage, fetchPublicJob, visitorApiHeaders } from './server';

/**
 * Tarjetas para compartir: un route handler por idioma (`/careers/:slug/og/es`,
 * `/careers/:slug/:jobId/og/en`). El idioma va en la URL y no en la cookie o Accept-Language, así
 * la caché del CDN nunca sirve una tarjeta en otro idioma. No se usa la convención
 * opengraph-image.tsx: dentro del grupo (careers) Next le agrega un sufijo hash a la URL que la
 * página no puede enlazar de forma estable. La página elige su tarjeta en generateMetadata
 * (ogImages), con alt traducido y la misma URL para twitter:image (un solo render por enlace).
 */
export function ogImagePath(pagePath: string, locale: Locale): string {
  return `${pagePath}/og/${locale}`;
}

/** Respuesta del route handler: la tarjeta, o 404 si el idioma o la página no existen. */
export async function ogRouteResponse(
  locale: string,
  render: (locale: Locale) => Promise<ImageResponse | null>,
): Promise<Response> {
  if (!isLocale(locale)) return new Response('Not found', { status: 404 });
  return (await render(locale)) ?? new Response('Not found', { status: 404 });
}

/** openGraph.images y twitter.images de una página de careers (misma URL, alt traducido). */
export function ogImages(
  pagePath: string,
  locale: Locale,
  alt: string,
): { openGraph: NonNullable<Metadata['openGraph']>; twitter: NonNullable<Metadata['twitter']> } {
  const url = ogImagePath(pagePath, locale);
  return {
    openGraph: { images: [{ url, alt, ...OG_SIZE, type: 'image/png' }] },
    twitter: { images: [{ url, alt }] },
  };
}

/**
 * Tarjeta de un puesto: título, empresa y nivel, modalidad, contrato y ubicación; el salario solo si
 * la empresa lo publicó (la API no lo manda si no). Vacante no pública (despublicada, cerrada o
 * inexistente): null (404).
 */
export async function renderJobOgImage(
  orgSlug: string,
  jobId: string,
  locale: Locale,
): Promise<ImageResponse | null> {
  const detail = await fetchPublicJob(orgSlug, jobId).catch(() => null);
  if (detail === null) return null;
  const { organization, job } = detail;
  const tl = await getTranslations({ locale, namespace: 'careers.levels' });
  const tp = await getTranslations({ locale, namespace: 'careers.posting' });
  const to = await getTranslations({ locale, namespace: 'careers.og' });
  const location = formatLocation(job.location, locale);
  const chips = [
    tl(job.level),
    job.workplaceType !== null ? tp(`workplace.${job.workplaceType}`) : null,
    job.employmentType !== null ? tp(`employment.${job.employmentType}`) : null,
    location,
  ].filter((chip): chip is string => chip !== null);
  return careersOgImage({
    orgName: organization.name,
    logo: await logoDataUrl(organization.slug, organization.logoVersion, {
      headers: await visitorApiHeaders(),
    }),
    title: job.title,
    subtitle: null,
    readout:
      job.salary !== null
        ? `${formatSalaryRange(job.salary, locale)} ${tp(`period.${job.salary.period}`)}`
        : null,
    chips,
    footer: to('poweredBy'),
  });
}

/** Tarjeta de la empresa: nombre, vacantes abiertas y su "sobre nosotros". Sin página: null. */
export async function renderOrgOgImage(
  orgSlug: string,
  locale: Locale,
): Promise<ImageResponse | null> {
  const page = await fetchCareersPage(orgSlug).catch(() => null);
  if (page === null) return null;
  const { organization } = page;
  const to = await getTranslations({ locale, namespace: 'careers.og' });
  const tc = await getTranslations({ locale, namespace: 'careers.company' });
  const tpage = await getTranslations({ locale, namespace: 'careers.page' });
  const chips = [
    organization.industry,
    organization.size !== null ? tc(`sizes.${organization.size}`) : null,
  ].filter((chip): chip is string => chip !== null);
  return careersOgImage({
    orgName: organization.name,
    logo: await logoDataUrl(organization.slug, organization.logoVersion, {
      headers: await visitorApiHeaders(),
    }),
    eyebrow: tpage('kicker'),
    title: organization.name,
    readout: to('openRoles', { count: page.jobs.length }),
    subtitle: organization.about ?? to('apply'),
    chips,
    footer: to('poweredBy'),
  });
}
