import { getFormatter, getTranslations } from 'next-intl/server';
import type { PublicOrganization } from '@hiremind/shared';
import { BrandMark, cn } from '@hiremind/ui';
import { logoPath, safeWebsite, websiteHost } from '@/lib/careers/posting';
import type { CareersStats } from '@/lib/careers/stats';
import { aboutRest, pickStatement } from '@/lib/careers/statement';
import { TrustLedger, TrustPills } from './trust-ledger';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

/**
 * Héroe de la página de empleos. La empresa es la protagonista: su marca (logo o monograma con su
 * acento) junto a su nombre como h1 (sin animación: es el LCP), una frase principal tomada de la
 * primera fuente que exista (su lema, primera oración del "sobre nosotros" o sus áreas) con la regla
 * de la marca, el resto del "sobre nosotros" y sus datos. El acento (regla, monograma, enlaces) es el
 * color de marca de la empresa si lo fijó (fase B: decisión aprobada que reemplaza la regla "el logo
 * nunca cambia los colores del sistema"; los tokens llegan ya ajustados a AA), o el ámbar. A la derecha (lg+), lo que el candidato
 * necesita saber del proceso; en móvil, tres pastillas. Al final, un centinela: cuando sube, el
 * masthead ofrece "Ver vacantes".
 */
export async function CompanyHero({
  organization,
  stats,
}: {
  organization: PublicOrganization;
  stats: CareersStats;
}) {
  const t = await getTranslations('careers.hero');
  const tc = await getTranslations('careers.company');
  const tcat = await getTranslations('careers.categories');
  const format = await getFormatter();
  const website = safeWebsite(organization.website);
  const statement = pickStatement({
    tagline: organization.tagline,
    about: organization.about,
    areas: stats.categories.map((category) => tcat(category)),
    areasSentence: (list) => t('statementAreas', { areas: list }),
    joinList: (items) => format.list(items, { type: 'conjunction' }),
    moreAreas: (count) => t('statementMore', { count }),
  });
  // En una sola línea de texto: con saltos de párrafo, line-clamp dejaría una línea vacía con "…".
  const rest = aboutRest(organization.about, statement).replace(/\s+/g, ' ').trim();
  // Con lema, el "sobre nosotros" completo va debajo: dos líneas bastan (el resto, en #empresa).
  const restLines = statement.source === 'tagline' ? 'line-clamp-2' : 'line-clamp-3';
  // El lema lo escribe la empresa y ya tiene tope (120 caracteres): nunca se corta con "…". Solo
  // la frase derivada del "sobre nosotros" se limita a 3 líneas en móvil.
  const statementClamp = statement.source === 'tagline' ? null : 'max-lg:line-clamp-3';
  const kicker =
    stats.newestPostedAt !== null
      ? t('kickerUpdated', {
          date: format.dateTime(new Date(stats.newestPostedAt), { dateStyle: 'medium' }),
        })
      : t('kicker');
  const facts = [
    organization.industry !== null
      ? { key: 'industry', label: tc('industry'), value: organization.industry }
      : null,
    organization.size !== null
      ? { key: 'size', label: tc('size'), value: tc(`sizes.${organization.size}`) }
      : null,
  ].filter((fact) => fact !== null);

  return (
    <section aria-labelledby="careers-org" className="border-b border-border">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 pb-6 pt-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12 lg:pb-12 lg:pt-12 lg-short:pb-6 lg-short:pt-6">
        <div className="min-w-0">
          <p className="font-mono text-folio uppercase text-text-2">{kicker}</p>
          <div className="mt-4 flex items-center gap-4 sm:gap-6 lg:mt-6 lg-short:mt-4">
            <BrandMark
              name={organization.name}
              src={logoPath(organization.slug, organization.logoVersion)}
              size="lg"
              tone="brand"
              decorative
              className="max-sm:size-14"
            />
            <h1
              id="careers-org"
              className="min-w-0 max-w-[16ch] text-balance break-words font-condensed text-display font-semibold"
            >
              {organization.name}
            </h1>
          </div>
          {statement.text !== '' ? (
            <p
              className={cn(
                'mt-6 max-w-[44ch] border-l-2 border-brand-mark pl-5 text-pretty text-statement text-foreground lg:mt-8 lg-short:mt-5',
                statementClamp,
              )}
            >
              {statement.text}
            </p>
          ) : null}
          {rest !== '' ? (
            <div className="mt-4 hidden max-w-[60ch] pl-[1.375rem] lg:block">
              <p className={cn(restLines, 'text-pretty text-lg text-text-2')}>{rest}</p>
              <a
                href={`#${CAREERS_SECTION_IDS.company}`}
                className="mt-2 inline-block text-sm text-brand-text underline decoration-brand-mark/60 underline-offset-4 hover:decoration-brand-mark"
              >
                {t('readMore')}
              </a>
            </div>
          ) : null}
          {facts.length > 0 || website !== null ? (
            <dl
              aria-label={tc('facts')}
              className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4 font-mono text-[0.8125rem] text-text-2"
            >
              {facts.map((fact, index) => (
                <div key={fact.key} className="flex items-center gap-4">
                  {index > 0 ? <span aria-hidden className="h-3 w-px bg-border" /> : null}
                  <dt className="sr-only">{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
              {website !== null ? (
                <div className="flex items-center gap-4">
                  {facts.length > 0 ? <span aria-hidden className="h-3 w-px bg-border" /> : null}
                  <dt className="sr-only">{tc('website')}</dt>
                  <dd>
                    <a
                      href={website}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-foreground underline decoration-border underline-offset-4 hover:decoration-brand-mark"
                    >
                      {websiteHost(website)} ↗<span className="sr-only"> {tc('newTab')}</span>
                    </a>
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          <TrustPills className="mt-4 lg:hidden" responseSlaDays={organization.responseSlaDays} />
        </div>
        <TrustLedger
          org={organization.name}
          responseSlaDays={organization.responseSlaDays}
          salaried={stats.salaried}
          total={stats.total}
          className="hidden lg:block"
        />
      </div>
      <span aria-hidden data-hero-end className="block h-px" />
    </section>
  );
}
