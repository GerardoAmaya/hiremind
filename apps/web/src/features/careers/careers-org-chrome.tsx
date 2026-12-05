import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { PublicOrganization } from '@hiremind/shared';
import { hasCandidateSessionHint } from '@/lib/candidate/server';
import { BrandStyle } from './brand-style';
import { CareersColophon } from './careers-colophon';
import { CareersMasthead } from './careers-masthead';
import { MastheadProvider, MastheadScrollState } from './masthead-state';

/**
 * Marco de la página de una empresa (lista y ficha): el scope de su marca (data-careers-brand, con
 * su color propio si lo tiene: un <style nonce> con los tokens AA ya derivados), el masthead fijo con
 * su identidad, el contenido y el cierre con colofón. Lo monta el layout de
 * /careers/[orgSlug] con la página ya pedida (cache() de React: el layout, la página y los
 * metadatos comparten una sola petición). Las rutas genéricas (cuenta, confirmar, borrar) siguen
 * con CareersChrome.
 */
export async function CareersOrgChrome({
  organization,
  count,
  benefits = false,
  nonce,
  children,
}: {
  organization: PublicOrganization;
  /** Nonce de la CSP de esta petición (para el <style> del color de marca). */
  nonce: string;
  count: number;
  /** La página de la empresa pinta la sección de beneficios (el índice la enlaza). */
  benefits?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations('careers.chrome');
  // Pista de sesión (sin secreto): solo decide si vale la pena consultar /me en el cliente.
  const hint = await hasCandidateSessionHint();
  return (
    <div data-careers-brand className="relative flex min-h-screen flex-col">
      <BrandStyle tokens={organization.brand} nonce={nonce} />
      <a
        href="#careers-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-60 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('skip')}
      </a>
      <MastheadProvider>
        <MastheadScrollState />
        <CareersMasthead
          organization={organization}
          count={count}
          benefits={benefits}
          hint={hint}
        />
        <main id="careers-main" tabIndex={-1} className="flex-1 focus:outline-none">
          {children}
        </main>
        <CareersColophon organization={organization} hint={hint} />
      </MastheadProvider>
    </div>
  );
}
