import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { BrandMark, Icon } from '@hiremind/ui';
import { EmbedHeight } from '@/features/careers/embed-height';
import { EMBED_CONTENT_ID } from '@/lib/careers/embed-protocol';
import { JobCard } from '@/features/careers/job-card';
import { careersPath } from '@/lib/api/careers';
import { byNewest } from '@/lib/careers/filters';
import { parseEmbedOptions } from '@/lib/careers/embed';
import { logoPath } from '@/lib/careers/posting';
import { fetchCareersPage } from '@/lib/careers/server';

export async function generateMetadata({
  params,
}: PageProps<'/careers/[orgSlug]/embed'>): Promise<Metadata> {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug).catch(() => null);
  const t = await getTranslations('careers.embed');
  if (page === null) return { title: 'HireMind AI', robots: { index: false } };
  return {
    title: t('metaTitle', { org: page.organization.name }),
    // Duplica la página de la empresa: la canónica apunta a ella (los buscadores consolidan ahí;
    // no se combina con noindex, que son señales contradictorias).
    alternates: { canonical: careersPath(page.organization.slug) },
  };
}

/**
 * Vacantes de la empresa para insertar en su propio sitio (iframe). Solo lectura: cada tarjeta
 * abre la vacante completa en otra pestaña (target=_blank rel=noopener); aquí no hay formularios,
 * sesión ni cookies. Tema e idioma por ?theme=dark|light y ?lang=es|en (lista blanca).
 */
export default async function CareersEmbedPage({
  params,
  searchParams,
}: PageProps<'/careers/[orgSlug]/embed'>) {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug);
  if (page === null) notFound();
  const { theme } = parseEmbedOptions(await searchParams);
  const t = await getTranslations('careers.embed');
  const { organization } = page;
  const jobs = byNewest(page.jobs);
  const companyHref = careersPath(organization.slug);

  return (
    <div data-theme={theme} className="min-h-screen bg-background">
      <EmbedHeight />
      {/* El alto automático mide este <main> (su contenido), no el contenedor de pantalla completa. */}
      <main id={EMBED_CONTENT_ID} className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:px-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark
              name={organization.name}
              src={logoPath(organization.slug, organization.logoVersion)}
              size="sm"
              decorative
            />
            <div className="min-w-0">
              <h1 className="truncate font-condensed text-xl font-semibold leading-tight">
                {t('title', { org: organization.name })}
              </h1>
              <p className="label-mono text-text-3">
                {t('count', { count: page.totalJobs ?? jobs.length })}
              </p>
            </div>
          </div>
          <a
            href={companyHref}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-10 items-center gap-2 text-sm text-text-2 underline-offset-4 hover:text-foreground hover:underline"
          >
            {t('viewAll')}
            <Icon name="external" size={14} />
            <span className="sr-only">({t('newTab')})</span>
          </a>
        </header>

        {jobs.length === 0 ? (
          <p className="border border-dashed border-control px-6 py-10 text-center text-text-2">
            {t('empty')}
          </p>
        ) : (
          <ul className="grid auto-rows-fr gap-3 md:grid-cols-2">
            {jobs.map((job) => (
              <li key={job.id} className="min-w-0">
                <JobCard slug={organization.slug} job={job} external headingLevel={2} />
              </li>
            ))}
          </ul>
        )}

        <footer className="flex justify-end pt-1">
          <a
            href="/"
            target="_blank"
            rel="noopener"
            className="text-xs text-text-3 underline-offset-4 hover:text-text-2 hover:underline"
          >
            {t('poweredBy')}
            <span className="sr-only"> ({t('newTab')})</span>
          </a>
        </footer>
      </main>
    </div>
  );
}
