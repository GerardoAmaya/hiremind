import { headers } from 'next/headers';
import { CareersChrome } from '@/features/careers/careers-chrome';
import { CareersOrgChrome } from '@/features/careers/careers-org-chrome';
import { fetchCareersPage } from '@/lib/careers/server';
import { hasBenefitsSection } from '@/lib/careers/stats';

/**
 * Marco de la página de una empresa y de sus vacantes. Empresa desconocida o sin página pública:
 * la barra genérica, y la página llama a notFound() (el 404 de careers se pinta igual que antes;
 * aquí no se llama a notFound para no saltarse ese not-found.tsx). Si la lista falla (tiempo de
 * espera, 5xx, 429), el layout no lanza: la ficha de una vacante solo depende de su propio endpoint
 * y se pinta con la barra genérica; la lista vuelve a pedir (misma promesa de cache()) y muestra su
 * error como antes.
 */
export default async function CareersOrgLayout({
  children,
  params,
}: LayoutProps<'/careers/[orgSlug]'>) {
  const { orgSlug } = await params;
  const page = await fetchCareersPage(orgSlug).catch(() => null);
  if (page === null) return <CareersChrome>{children}</CareersChrome>;
  // Nonce de la CSP (lo pone src/proxy.ts): el color de marca va en un <style nonce>.
  const nonce = (await headers()).get('x-nonce') ?? '';
  return (
    <CareersOrgChrome
      nonce={nonce}
      organization={page.organization}
      count={page.totalJobs ?? page.jobs.length}
      benefits={hasBenefitsSection(page)}
    >
      {children}
    </CareersOrgChrome>
  );
}
