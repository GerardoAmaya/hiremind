import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { PublicOrganization } from '@hiremind/shared';
import { BrandMark, buttonVariants, cn, HudFrame, Icon, SocialLinks } from '@hiremind/ui';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';
import { careersPath } from '@/lib/careers/paths';
import { logoPath, safeWebsite, websiteHost } from '@/lib/careers/posting';
import { socialItems } from '@/lib/careers/social';
import { siteUrl } from '@/lib/site';
import { CANDIDATE_SIGN_IN_PATH } from '@/lib/candidate/paths';
import { CareersFooter } from './careers-footer';
import { Folio } from './folio';
import { OnListPage } from './masthead-state';
import { ShareBar } from './share-bar';

// Bajo sm los botones de cierre ocupan el ancho y su texto se parte en líneas: con whitespace-nowrap
// y overflow-hidden del botón, "Crea tu perfil y aplica en un clic" se cortaba por ambos lados a
// 390 px (y la flecha desaparecía).
const WRAP_SM =
  'max-sm:h-auto max-sm:min-h-12 max-sm:w-full max-sm:whitespace-normal max-sm:py-3 max-sm:text-center';

/** Perfil de candidato si hay pista de sesión; si no, "Entrar" (que crea la cuenta). */
export function candidateProfileHref(hint: boolean): string {
  return hint ? '/candidate/profile' : CANDIDATE_SIGN_IN_PATH;
}

/**
 * Cierre de la página de empleos: una banda final con la invitación a dejar el perfil (aunque no
 * haya un puesto a la medida), el compromiso de respuesta de la empresa si lo fijó (fase B), su
 * sitio y, en la lista, compartir la página; debajo, el colofón con la empresa y sus redes, la
 * política de datos, "Borrar mis datos", tema e idioma, y la única firma de HireMind de la página
 * (texto, sin enlace: la página es de la empresa).
 */
export async function CareersColophon({
  organization,
  hint,
}: {
  organization: PublicOrganization;
  hint: boolean;
}) {
  const t = await getTranslations('careers');
  const website = safeWebsite(organization.website);
  const canonical = new URL(careersPath(organization.slug), siteUrl()).toString();
  const social = socialItems(organization.socialLinks, (network) =>
    t(`companySection.networks.${network}`),
  );
  return (
    <>
      <section
        aria-labelledby="careers-closing"
        className="mx-auto w-full max-w-6xl px-4 pb-12 pt-6 sm:px-8 lg:pb-16"
      >
        <HudFrame className="border-t-2 border-t-brand px-5 py-8 sm:px-10 sm:py-10">
          <Folio>{t('closing.folio')}</Folio>
          <h2
            id="careers-closing"
            className="mt-4 max-w-[22ch] text-balance font-condensed text-section font-semibold"
          >
            {t('closing.title')}
          </h2>
          {organization.responseSlaDays !== null ? (
            <p className="mt-4 inline-flex items-center gap-2.5 border border-border bg-background px-3 py-1.5 font-mono text-xs text-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-brand-mark" />
              {t('closing.sla', { org: organization.name, days: organization.responseSlaDays })}
            </p>
          ) : null}
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              href={candidateProfileHref(hint)}
              className={cn(buttonVariants({ variant: 'brand', size: 'lg' }), 'hm-nudge', WRAP_SM)}
            >
              {t('closing.profile')}
              <Icon name="arrowRight" />
            </Link>
            {website !== null ? (
              <a
                href={website}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'lg' }),
                  'hm-nudge',
                  WRAP_SM,
                )}
              >
                {t('closing.website', { host: websiteHost(website) })}
                <Icon name="external" />
                <span className="sr-only"> {t('company.newTab')}</span>
              </a>
            ) : null}
          </div>
          <OnListPage>
            <ShareBar
              scope="page"
              url={canonical}
              title={t('index.title')}
              org={organization.name}
              className="mt-8 border-t border-border pt-6"
            />
          </OnListPage>
        </HudFrame>
      </section>
      <footer aria-label={t('colophon.label')} className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-sm sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] lg:items-start">
          <div className="min-w-0 space-y-4">
            <div className="flex min-w-0 items-center gap-3">
              <BrandMark
                name={organization.name}
                src={logoPath(organization.slug, organization.logoVersion)}
                size="sm"
                tone="brand"
                decorative
              />
              <p className="truncate font-condensed text-lg font-semibold">{organization.name}</p>
            </div>
            <SocialLinks
              items={social}
              label={t('companySection.social', { org: organization.name })}
              newTabLabel={t('company.newTab')}
            />
          </div>
          <div className="space-y-4 text-text-2">
            <p className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <CareersFooter />
              <Link
                href="/careers/delete"
                className="underline-offset-4 hover:text-foreground hover:underline"
              >
                {t('colophon.delete')}
              </Link>
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <ThemePreferenceSwitch />
              <LocaleSwitch />
            </div>
          </div>
          <p className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2 lg:text-right">
            {t('colophon.signature')}
          </p>
        </div>
      </footer>
    </>
  );
}
