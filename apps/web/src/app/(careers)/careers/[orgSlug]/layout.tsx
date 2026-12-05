import { CareersChrome } from '@/features/careers/careers-chrome';
import { CareersOrgChrome } from '@/features/careers/careers-org-chrome';
import { fetchCareersPage } from '@/lib/careers/server';

/**
 * Marco de la página de una empresa y de sus vacantes. Empresa desconocida o sin página pública:
 * la barra genérica, y la página llama a notFound() (el 404 de careers se pinta igual que antes;
 * aquí no se llama a notFound para no saltarse ese not-found.tsx).
 */
export default async function CareersOrgLayout({
  children,
  params,
}: LayoutProps<'/careers/[orgSlug]'>) {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug);
  if (page === null) return <CareersChrome>{children}</CareersChrome>;
  return (
    <CareersOrgChrome organization={page.organization} count={page.totalJobs ?? page.jobs.length}>
      {children}
    </CareersOrgChrome>
  );
}
