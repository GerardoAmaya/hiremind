import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { ScrollReveal } from '@hiremind/ui';
import { BenefitsSection } from '@/features/careers/benefits-section';
import { CareersBeacon } from '@/features/careers/careers-beacon';
import { candidateProfileHref } from '@/features/careers/careers-colophon';
import { CareersProcessSection } from '@/features/careers/careers-process-section';
import { CompanyHero } from '@/features/careers/company-hero';
import { CompanySection } from '@/features/careers/company-section';
import { RoleManifest } from '@/features/careers/role-manifest';
import { SpecStrip } from '@/features/careers/spec-strip';
import { careersPath } from '@/lib/api/careers';
import { hasCandidateSessionHint } from '@/lib/candidate/server';
import { parseManifestFilters, reconcileManifestFilters } from '@/lib/careers/filters';
import { ogImages } from '@/lib/careers/og-routes';
import { safeWebsite, websiteHost } from '@/lib/careers/posting';
import { fetchCareersPage } from '@/lib/careers/server';
import { hasBenefitsSection } from '@/lib/careers/stats';
import { deriveCareersStats } from '@/lib/careers/stats';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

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
 * Página pública de empleos de una empresa (SSR, sin sesión). La empresa es el héroe (con lo que
 * el candidato necesita saber del proceso), una tira de cifras derivadas de sus vacantes y las
 * secciones numeradas: vacantes (con filtros y estado inicial desde la URL), cómo contratamos, los
 * beneficios (si las vacantes dicen alguno) y la empresa. El masthead y el cierre los pone el layout. Desconocida o no pública: la página 404 de
 * careers (not-found.tsx).
 */
export default async function CareersPage({
  params,
  searchParams,
}: PageProps<'/careers/[orgSlug]'>) {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug);
  if (page === null) notFound();
  const { organization, jobs } = page;
  const ti = await getTranslations('careers.index');
  const format = await getFormatter();
  // Filtros de la URL, sin los que no existen en esta lista (link viejo o compartido).
  const initial = reconcileManifestFilters(parseManifestFilters(await searchParams), jobs);
  const stats = deriveCareersStats(jobs);
  const capped = page.totalJobs !== undefined && page.totalJobs > jobs.length;
  const website = safeWebsite(organization.website);
  const hint = await hasCandidateSessionHint();
  const updatedLabel =
    stats.sameDay && stats.newestPostedAt !== null
      ? ti('updated', {
          date: format.dateTime(new Date(stats.newestPostedAt), { day: '2-digit', month: 'short' }),
        })
      : null;

  return (
    <>
      <CareersBeacon slug={organization.slug} />
      <CompanyHero organization={organization} stats={stats} />
      <SpecStrip stats={stats} capped={capped} organization={organization} />
      <section
        id={CAREERS_SECTION_IDS.roles}
        aria-labelledby="vacantes-title"
        className="mx-auto max-w-6xl px-4 pb-12 pt-5 sm:px-8 sm:pt-8 lg:pb-14 lg:pt-12 lg-short:pt-6"
      >
        <RoleManifest
          slug={organization.slug}
          jobs={jobs}
          initial={initial.filters}
          staleQuery={initial.stale}
          totalJobs={page.totalJobs}
          orgName={organization.name}
          profileHref={candidateProfileHref(hint)}
          website={website === null ? null : { href: website, host: websiteHost(website) }}
          updatedLabel={updatedLabel}
        />
      </section>
      <CareersProcessSection org={organization.name} modes={stats.modes} />
      <BenefitsSection
        benefits={page.benefitsSummary}
        perks={organization.perks}
        total={jobs.length}
        folio="03"
      />
      <CompanySection
        organization={organization}
        jobs={jobs}
        stats={stats}
        folio={hasBenefitsSection(page) ? '04' : '03'}
      />
      <ScrollReveal />
    </>
  );
}
