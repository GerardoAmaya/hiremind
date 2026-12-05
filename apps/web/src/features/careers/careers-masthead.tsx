import { getTranslations } from 'next-intl/server';
import type { PublicOrganization } from '@hiremind/shared';
import { BrandMark } from '@hiremind/ui';
import { CandidateMenu } from '@/features/candidate-account/candidate-menu';
import { careersPath } from '@/lib/careers/paths';
import { logoPath } from '@/lib/careers/posting';
import { CareersPrefsMenu } from './careers-prefs-menu';
import {
  MastheadCenter,
  MastheadCta,
  MastheadIdentity,
  type MastheadSection,
} from './masthead-state';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

/**
 * Parte un texto traducido alrededor del nombre ("Volver a {org}" → "Volver a " y ""): el nombre
 * visible queda dentro del nombre accesible del enlace y el resto va como texto solo para lectores
 * (sin aria-label, que debe contener el texto visible: WCAG 2.5.3).
 */
function aroundName(text: string, name: string): { before: string; after: string } {
  const index = text.indexOf(name);
  if (index < 0) return { before: '', after: ` (${text})` };
  return { before: text.slice(0, index), after: text.slice(index + name.length) };
}

/** Conteo de dos cifras en mono ("09"): el índice se lee como un folio. */
export function folioCount(count: number): string {
  return String(count).padStart(2, '0');
}

/**
 * Barra fija de la página de empleos (lista y ficha; nunca en el insertable). Siempre de 56 px y en
 * una sola fila: a la izquierda la empresa (marca y nombre, enlazan a su página; HireMind no
 * aparece), al centro el índice de secciones (lista, lg+) o el título de la vacante al desplazarse
 * (ficha), y a la derecha el botón principal, las preferencias y la cuenta. Lo que depende del
 * scroll vive en la isla masthead-state.tsx.
 */
export async function CareersMasthead({
  organization,
  count,
  benefits = false,
  hint,
}: {
  organization: PublicOrganization;
  count: number;
  /** Solo si la sección de beneficios se pinta (nunca un enlace a algo que no está). */
  benefits?: boolean;
  hint: boolean;
}) {
  const t = await getTranslations('careers.masthead');
  const href = careersPath(organization.slug);
  const sections: MastheadSection[] = [
    { id: CAREERS_SECTION_IDS.roles, label: t('roles'), count: folioCount(count) },
    { id: CAREERS_SECTION_IDS.process, label: t('process') },
    ...(benefits ? [{ id: CAREERS_SECTION_IDS.benefits, label: t('benefits') }] : []),
    { id: CAREERS_SECTION_IDS.company, label: t('company') },
  ];
  return (
    <header
      data-careers-masthead
      className="sticky top-0 z-50 h-(--hm-careers-nav-h) border-b border-transparent bg-background"
    >
      <div className="mx-auto flex h-full max-w-6xl items-center gap-3 px-4 sm:gap-4 sm:px-8">
        <MastheadIdentity
          href={href}
          label={aroundName(t('home', { org: organization.name }), organization.name)}
          backLabel={aroundName(t('back', { org: organization.name }), organization.name)}
        >
          <BrandMark
            name={organization.name}
            src={logoPath(organization.slug, organization.logoVersion)}
            size="sm"
            tone="brand"
            decorative
            priority
            className="size-9 p-1"
          />
          <span className="min-w-0 truncate font-condensed text-[1.0625rem] font-semibold leading-none text-foreground sm:max-w-[18rem]">
            {organization.name}
          </span>
        </MastheadIdentity>
        <div className="flex h-full min-w-0 flex-1 items-center justify-center">
          <MastheadCenter sections={sections} navLabel={t('sections')} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <MastheadCta count={count} />
          <CareersPrefsMenu hint={hint} />
          <div className="max-sm:hidden">
            <CandidateMenu hint={hint} />
          </div>
        </div>
      </div>
    </header>
  );
}
