import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import type { PublicJobSummary, PublicOrganization } from '@hiremind/shared';
import { BrandMark, cn, HudFrame, SegmentedMeter } from '@hiremind/ui';
import { logoPath, safeWebsite, websiteHost } from '@/lib/careers/posting';
import { hiringPlaces, workplaceSplit, type CareersStats } from '@/lib/careers/stats';
import { Folio } from './folio';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

/**
 * Sección 03 (04 con beneficios), la empresa. Con "sobre nosotros": el texto completo (capitular con el acento de la
 * marca) y, al lado, una ficha fija con sus datos, dónde contrata y en qué modalidad. Sin "sobre
 * nosotros" (el estado de hoy de muchas empresas): la sección se llama "Dónde y cómo trabajamos" y
 * la ficha se extiende a lo ancho (ubicaciones, modalidad, idiomas). Nunca encabezados vacíos.
 */
export async function CompanySection({
  organization,
  jobs,
  stats,
  folio = '03',
}: {
  organization: PublicOrganization;
  jobs: readonly PublicJobSummary[];
  stats: CareersStats;
  /** 03, o 04 si antes va la sección de beneficios (los folios siguen la secuencia visible). */
  folio?: string;
}) {
  const t = await getTranslations('careers.companySection');
  const tc = await getTranslations('careers.company');
  const tw = await getTranslations('careers.posting.workplace');
  const format = await getFormatter();
  const locale = await getLocale();
  const website = safeWebsite(organization.website);
  const places = hiringPlaces(jobs, locale);
  const split = workplaceSplit(jobs);
  const splitTotal = split.reduce((sum, item) => sum + item.count, 0);
  const about = organization.about?.trim() ?? '';
  const paragraphs = about
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  const hasAbout = paragraphs.length > 0;
  const facts = [
    organization.industry !== null
      ? { key: 'industry', label: tc('industry'), value: organization.industry }
      : null,
    organization.size !== null
      ? { key: 'size', label: tc('size'), value: tc(`sizes.${organization.size}`) }
      : null,
  ].filter((fact) => fact !== null);

  // wide: sin "sobre nosotros" la lista ocupa dos columnas de la ficha (es la más larga).
  const placesBlock = (wide: boolean) =>
    places.length > 0 ? (
      <div className={cn('space-y-3', wide && 'md:col-span-2')}>
        <h3 className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
          {t('where')}
        </h3>
        <ul
          className={cn(
            'border-t border-border text-sm',
            wide && 'sm:grid sm:grid-cols-2 sm:gap-x-8',
          )}
        >
          {places.slice(0, 8).map((place) => (
            <li
              key={place.label}
              className="flex items-baseline justify-between gap-4 border-b border-border py-2"
            >
              <span className="min-w-0 truncate text-foreground">{place.label}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-text-2">
                <span aria-hidden>{String(place.count).padStart(2, '0')}</span>
                <span className="sr-only">{t('rolesIn', { count: place.count })}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  const modeBlock =
    split.length > 0 ? (
      <div className="space-y-3">
        <h3 className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
          {t('modality')}
        </h3>
        <ul className="space-y-3 text-sm">
          {split.map((item) => (
            <li
              key={item.mode}
              className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3"
            >
              <span className="text-foreground">{tw(item.mode)}</span>
              <SegmentedMeter
                value={item.count / splitTotal}
                segments={12}
                tone="brand"
                label={t('modeMeter', {
                  mode: tw(item.mode),
                  count: item.count,
                  total: splitTotal,
                })}
              />
              <span aria-hidden className="font-mono text-xs tabular-nums text-text-2">
                {item.count}/{splitTotal}
              </span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  const languagesBlock =
    stats.languages.length > 0 ? (
      <div className="space-y-3">
        <h3 className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
          {t('languages')}
        </h3>
        <p className="text-sm text-foreground">
          {/* Nombres del idioma (el encabezado ya dice "de entrevista"), unidos como en el idioma. */}
          {format.list(
            stats.languages.map((language) => t(`languageNames.${language}`)),
            { type: 'conjunction' },
          )}
        </p>
      </div>
    ) : null;

  const factList =
    facts.length > 0 || website !== null ? (
      <dl className="divide-y divide-border border-y border-border text-sm">
        {facts.map((fact) => (
          <div key={fact.key} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-text-2">{fact.label}</dt>
            <dd className="text-right text-foreground">{fact.value}</dd>
          </div>
        ))}
        {website !== null ? (
          <div className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-text-2">{tc('website')}</dt>
            <dd className="min-w-0 truncate text-right">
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
    ) : null;

  const identity = (
    <div className="flex min-w-0 items-center gap-3">
      <BrandMark
        name={organization.name}
        src={logoPath(organization.slug, organization.logoVersion)}
        size="md"
        tone="brand"
        decorative
      />
      <p className="min-w-0 truncate font-condensed text-xl font-semibold">{organization.name}</p>
    </div>
  );

  return (
    <section
      id={CAREERS_SECTION_IDS.company}
      aria-labelledby="empresa-title"
      className="mx-auto max-w-6xl px-4 py-12 sm:px-8 lg:py-14"
    >
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2 border-t border-border pt-4">
        <Folio className="self-center">{folio}</Folio>
        <h2 id="empresa-title" className="font-condensed text-section font-semibold">
          {hasAbout ? t('titleAbout', { org: organization.name }) : t('titleWhere')}
        </h2>
      </div>
      {hasAbout ? (
        <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-12">
          <article className="max-w-[62ch] space-y-5 text-pretty text-lg leading-[1.7] text-text-2 max-lg:order-2">
            {paragraphs.map((paragraph, index) => (
              <p
                key={index}
                className={cn(
                  'whitespace-pre-line',
                  index === 0 &&
                    'first-letter:float-left first-letter:mr-3 first-letter:mt-1.5 first-letter:font-condensed first-letter:text-[5.5rem] first-letter:font-semibold first-letter:leading-[0.78] first-letter:text-brand-text',
                )}
              >
                {paragraph}
              </p>
            ))}
          </article>
          <HudFrame className="space-y-6 self-start px-5 py-5 max-lg:order-1 lg:sticky lg:top-[calc(var(--hm-careers-nav-h)+1.5rem)]">
            <h3 className="sr-only">{t('factSheet', { org: organization.name })}</h3>
            {identity}
            {factList}
            {placesBlock(false)}
            {modeBlock}
            {languagesBlock}
          </HudFrame>
        </div>
      ) : (
        <HudFrame className="mt-10 px-5 py-6 sm:px-6">
          <h3 className="sr-only">{t('factSheet', { org: organization.name })}</h3>
          <div className="flex flex-wrap items-center justify-between gap-4">
            {identity}
            {factList !== null ? (
              <div className="w-full sm:w-auto sm:min-w-[18rem]">{factList}</div>
            ) : null}
          </div>
          {places.length > 0 || modeBlock !== null || languagesBlock !== null ? (
            <div className="mt-6 grid gap-8 border-t border-border pt-6 md:grid-cols-3">
              {placesBlock(true)}
              {modeBlock !== null || languagesBlock !== null ? (
                <div className="space-y-8">
                  {modeBlock}
                  {languagesBlock}
                </div>
              ) : null}
            </div>
          ) : null}
        </HudFrame>
      )}
    </section>
  );
}
