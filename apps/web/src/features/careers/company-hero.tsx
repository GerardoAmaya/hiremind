import { getTranslations } from 'next-intl/server';
import type { PublicOrganization } from '@hiremind/shared';
import { BrandMark, CountUp, HudFrame, Icon } from '@hiremind/ui';
import { logoPath, safeWebsite, websiteHost } from '@/lib/careers/posting';

/**
 * Héroe de la página de empleos: la marca de la empresa (logo o monograma) junto a su nombre,
 * su "sobre nosotros" como texto plano y una tira de datos (industria, tamaño, sitio). El conteo
 * de puestos abiertos queda a la derecha. El logo nunca cambia los colores del sistema.
 */
export async function CompanyHero({
  organization,
  count,
}: {
  organization: PublicOrganization;
  count: number;
}) {
  const t = await getTranslations('careers.page');
  const tc = await getTranslations('careers.company');
  const website = safeWebsite(organization.website);
  const facts = [
    organization.industry !== null
      ? {
          key: 'industry',
          icon: 'layers' as const,
          label: tc('industry'),
          value: organization.industry,
        }
      : null,
    organization.size !== null
      ? {
          key: 'size',
          icon: 'users' as const,
          label: tc('size'),
          value: tc(`sizes.${organization.size}`),
        }
      : null,
  ].filter((fact) => fact !== null);

  return (
    <section className="border-b border-border">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-12 pt-14 sm:px-8 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-end lg:pb-16 lg:pt-24">
        <div className="space-y-6">
          <p className="text-sm text-text-3">{t('kicker')}</p>
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:gap-6">
            <BrandMark
              name={organization.name}
              src={logoPath(organization.slug, organization.logoVersion)}
              size="lg"
              decorative
            />
            <h1 className="max-w-[16ch] text-balance font-condensed text-5xl font-semibold leading-[0.95] tracking-tight sm:text-7xl">
              {organization.name}
            </h1>
          </div>
          {organization.about !== null ? (
            <div className="max-w-[60ch] space-y-3">
              <h2 className="sr-only">{tc('about', { org: organization.name })}</h2>
              <p className="whitespace-pre-line text-pretty text-lg text-text-2">
                {organization.about}
              </p>
              <p className="text-sm text-text-3">{t('lede')}</p>
            </div>
          ) : (
            <p className="max-w-[56ch] text-lg text-text-2">{t('lede')}</p>
          )}
          {facts.length > 0 || website !== null ? (
            <dl
              aria-label={tc('facts')}
              className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4 text-sm"
            >
              {facts.map((fact) => (
                <div key={fact.key} className="flex items-center gap-2">
                  <Icon name={fact.icon} size={14} className="text-text-3" />
                  <dt className="sr-only">{fact.label}</dt>
                  <dd className="text-text-2">{fact.value}</dd>
                </div>
              ))}
              {website !== null ? (
                <div className="flex items-center gap-2">
                  <Icon name="globe" size={14} className="text-text-3" />
                  <dt className="sr-only">{tc('website')}</dt>
                  <dd>
                    <a
                      href={website}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-foreground underline decoration-border underline-offset-4 hover:decoration-amber"
                    >
                      {websiteHost(website)}
                      <span className="sr-only"> {tc('newTab')}</span>
                    </a>
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
        </div>
        <HudFrame lockOn className="px-6 py-5">
          <p className="font-mono text-6xl tabular-nums leading-none text-amber-text">
            <CountUp value={count} durationMs={900} delayMs={200} />
          </p>
          <p className="mt-3 text-sm text-text-2">{t('openRoles', { count })}</p>
        </HudFrame>
      </div>
    </section>
  );
}
