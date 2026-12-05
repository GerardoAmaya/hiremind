import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CompanyHero } from '@/features/careers/company-hero';
import { RoleManifest } from '@/features/careers/role-manifest';
import { careersPath } from '@/lib/api/careers';
import { parseManifestFilters } from '@/lib/careers/filters';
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
  return {
    title,
    description,
    alternates: { canonical: careersPath(page.organization.slug) },
    // La imagen la pone opengraph-image.tsx de este segmento (y twitter-image.tsx).
    openGraph: { title, description, type: 'website', url: careersPath(page.organization.slug) },
    twitter: { card: 'summary_large_image', title, description },
  };
}

/**
 * Página pública de empleos de una empresa (SSR, sin sesión). La empresa y su conteo son el héroe;
 * debajo, el manifiesto de puestos con filtros en el cliente. Desconocida o no pública: 404.
 */
export default async function CareersPage({
  params,
  searchParams,
}: PageProps<'/careers/[orgSlug]'>) {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug);
  if (page === null) notFound();
  const t = await getTranslations('careers.page');
  const initial = parseManifestFilters(await searchParams);
  const count = page.jobs.length;

  return (
    <>
      <CompanyHero organization={page.organization} count={count} />
      <section
        aria-labelledby="careers-roles"
        className="mx-auto max-w-6xl px-4 py-10 sm:px-8 lg:py-14"
      >
        <h2 id="careers-roles" className="mb-6 font-condensed text-3xl font-medium">
          {t('rolesTitle')}
        </h2>
        <RoleManifest slug={page.organization.slug} jobs={page.jobs} initial={initial} />
      </section>
    </>
  );
}
