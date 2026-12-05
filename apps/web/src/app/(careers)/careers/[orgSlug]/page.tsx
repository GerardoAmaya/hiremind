import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CountUp, HudFrame } from '@hiremind/ui';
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
    openGraph: { title, description, type: 'website', url: careersPath(page.organization.slug) },
    twitter: { card: 'summary', title, description },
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
      <section className="border-b border-border">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-12 pt-14 sm:px-8 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-end lg:pb-16 lg:pt-24">
          <div className="space-y-6">
            <p className="text-sm text-text-3">{t('kicker')}</p>
            <h1 className="max-w-[16ch] text-balance font-condensed text-5xl font-semibold leading-[0.95] tracking-tight sm:text-7xl">
              {page.organization.name}
            </h1>
            <p className="max-w-[56ch] text-lg text-text-2">{t('lede')}</p>
          </div>
          <HudFrame lockOn className="px-6 py-5">
            <p className="font-mono text-6xl tabular-nums leading-none text-amber-text">
              <CountUp value={count} durationMs={900} delayMs={200} />
            </p>
            <p className="mt-3 text-sm text-text-2">{t('openRoles', { count })}</p>
          </HudFrame>
        </div>
      </section>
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
