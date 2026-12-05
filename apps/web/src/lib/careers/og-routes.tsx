// Solo servidor: contenido de las imágenes OpenGraph/Twitter de la página de empleos.
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ImageResponse } from 'next/og';
import { careersOgImage, logoDataUrl } from './og';
import { formatLocation, formatSalaryRange } from './posting';
import { fetchCareersPage, fetchPublicJob } from './server';

/**
 * Tarjeta de un puesto: título, empresa y nivel, modalidad, contrato y ubicación; el salario solo si
 * la empresa lo publicó (la API no lo manda si no).
 */
export async function renderJobOgImage(orgSlug: string, jobId: string): Promise<ImageResponse> {
  const detail = await fetchPublicJob(orgSlug, jobId).catch(() => null);
  if (detail === null) notFound();
  const { organization, job } = detail;
  const locale = await getLocale();
  const tl = await getTranslations('careers.levels');
  const tp = await getTranslations('careers.posting');
  const to = await getTranslations('careers.og');
  const location = formatLocation(job.location, locale);
  const chips = [
    tl(job.level),
    job.workplaceType !== null ? tp(`workplace.${job.workplaceType}`) : null,
    job.employmentType !== null ? tp(`employment.${job.employmentType}`) : null,
    location,
  ].filter((chip): chip is string => chip !== null);
  return careersOgImage({
    orgName: organization.name,
    logo: await logoDataUrl(organization.slug, organization.logoVersion),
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

/** Tarjeta de la empresa: nombre, plazas abiertas y su "sobre nosotros". */
export async function renderOrgOgImage(orgSlug: string): Promise<ImageResponse> {
  const page = await fetchCareersPage(orgSlug).catch(() => null);
  if (page === null) notFound();
  const { organization } = page;
  const to = await getTranslations('careers.og');
  const tc = await getTranslations('careers.company');
  const tpage = await getTranslations('careers.page');
  const chips = [
    organization.industry,
    organization.size !== null ? tc(`sizes.${organization.size}`) : null,
  ].filter((chip): chip is string => chip !== null);
  return careersOgImage({
    orgName: organization.name,
    logo: await logoDataUrl(organization.slug, organization.logoVersion),
    eyebrow: tpage('kicker'),
    title: organization.name,
    readout: to('openRoles', { count: page.jobs.length }),
    subtitle: organization.about ?? to('apply'),
    chips,
    footer: to('poweredBy'),
  });
}
