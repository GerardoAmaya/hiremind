import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ScrollReveal } from '@hiremind/ui';
import { CareersBeacon } from '@/features/careers/careers-beacon';
import { CompanyHero } from '@/features/careers/company-hero';
import { RoleManifest } from '@/features/careers/role-manifest';
import { careersPath } from '@/lib/api/careers';
import { parseManifestFilters, reconcileManifestFilters } from '@/lib/careers/filters';
import { ogImages } from '@/lib/careers/og-routes';
import { fetchCareersPage } from '@/lib/careers/server';

export async function generateMetadata({
  params,
}: PageProps<'/careers/[orgSlug]'>): Promise<Metadata> {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug).catch(() => null);
  if (page === null) return { title: 'HireMind AI', robots: { index: false } };
  const t = await getTranslations('careers.page');
  const title = t('metaTitle', { org: page.organization.name });
  const description = t('metaDescription', {
    org: page.organization.name,
    count: page.jobs.length,
  });
  const url = careersPath(page.organization.slug);
  const to = await getTranslations('careers.og');
  // Tarjeta de opengraph-image.tsx en el idioma de la página (alt traducido, misma URL en X).
  const images = ogImages(url, await getLocale(), to('orgAlt', { org: page.organization.name }));
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, type: 'website', url, ...images.openGraph },
    twitter: { card: 'summary_large_image', title, description, ...images.twitter },
  };
}

/**
 * Página pública de empleos de una empresa (SSR, sin sesión). La empresa y su conteo son el héroe;
 * debajo, las vacantes con la barra de filtros (estado inicial desde la URL). Desconocida o no
 * pública: la página 404 de careers (not-found.tsx).
 */
export default async function CareersPage({
  params,
  searchParams,
}: PageProps<'/careers/[orgSlug]'>) {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug);
  if (page === null) notFound();
  const t = await getTranslations('careers.page');
  // Filtros de la URL, sin los que no existen en esta lista (link viejo o compartido).
  const initial = reconcileManifestFilters(parseManifestFilters(await searchParams), page.jobs);
  // Total real (la lista trae las más recientes, con tope); una API anterior no lo manda.
  const count = page.totalJobs ?? page.jobs.length;

  return (
    <>
      <CareersBeacon slug={page.organization.slug} />
      <CompanyHero organization={page.organization} count={count} />
      <section
        aria-labelledby="careers-roles"
        className="mx-auto max-w-6xl px-4 py-10 sm:px-8 lg:py-14"
      >
        <h2 id="careers-roles" className="mb-6 font-condensed text-3xl font-medium">
          {t('rolesTitle')}
        </h2>
        <RoleManifest
          slug={page.organization.slug}
          jobs={page.jobs}
          initial={initial.filters}
          staleQuery={initial.stale}
          totalJobs={page.totalJobs}
        />
      </section>
      <ScrollReveal />
    </>
  );
}
