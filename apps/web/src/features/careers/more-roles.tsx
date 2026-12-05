import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import type { PublicJobSummary, PublicOrganization } from '@hiremind/shared';
import { BrandMark, HudFrame, Icon } from '@hiremind/ui';
import { byNewest } from '@/lib/careers/filters';
import { careersPath } from '@/lib/careers/paths';
import { logoPath } from '@/lib/careers/posting';
import { deriveCareersStats } from '@/lib/careers/stats';
import { pickStatement } from '@/lib/careers/statement';
import { JobRow } from './job-row';

/** Cuántas vacantes sugiere la ficha al final. */
export const MORE_ROLES_MAX = 3;

/** Otras vacantes: primero las de la misma área, luego las más recientes; nunca la actual. */
export function pickMoreRoles(
  jobs: readonly PublicJobSummary[],
  current: Pick<PublicJobSummary, 'id' | 'category'>,
  max: number = MORE_ROLES_MAX,
): PublicJobSummary[] {
  const others = byNewest(jobs.filter((job) => job.id !== current.id));
  const same = others.filter((job) => job.category === current.category);
  const rest = others.filter((job) => job.category !== current.category);
  return [...same, ...rest].slice(0, max);
}

/**
 * Después del contenido de la ficha: la tarjeta de la empresa (marca, su frase, datos y el enlace a
 * todas sus vacantes) y "Más vacantes en {org}" con hasta tres filas. Las vacantes vienen de la
 * página de la empresa que ya pidió el layout (cache() de React: sin petición extra). Sin otras
 * vacantes, solo la tarjeta.
 */
export async function CompanyAndMoreRoles({
  organization,
  jobs,
  total,
  current,
}: {
  organization: PublicOrganization;
  jobs: readonly PublicJobSummary[];
  total: number;
  current: Pick<PublicJobSummary, 'id' | 'category'>;
}) {
  const t = await getTranslations('careers.job');
  const th = await getTranslations('careers.hero');
  const tc = await getTranslations('careers.company');
  const tcat = await getTranslations('careers.categories');
  const format = await getFormatter();
  const more = pickMoreRoles(jobs, current);
  const stats = deriveCareersStats(jobs);
  const statement = pickStatement({
    tagline: organization.tagline,
    about: organization.about,
    areas: stats.categories.map((category) => tcat(category)),
    areasSentence: (list) => th('statementAreas', { areas: list }),
    joinList: (items) => format.list(items, { type: 'conjunction' }),
    moreAreas: (count) => th('statementMore', { count }),
    max: 280,
  });
  const facts = [
    organization.industry,
    organization.size !== null ? tc(`sizes.${organization.size}`) : null,
  ].filter((fact) => fact !== null);
  return (
    <section aria-labelledby="job-company" data-reveal="block" className="border-t border-border">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-12 lg:py-16">
        <HudFrame className="self-start space-y-4 px-5 py-5">
          <h2 id="job-company" className="sr-only">
            {t('companyTitle')}
          </h2>
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark
              name={organization.name}
              src={logoPath(organization.slug, organization.logoVersion)}
              size="md"
              tone="brand"
              decorative
            />
            <p className="min-w-0 truncate font-condensed text-xl font-semibold">
              {organization.name}
            </p>
          </div>
          {statement.text !== '' ? (
            <p className="text-pretty text-text-2">{statement.text}</p>
          ) : null}
          {facts.length > 0 ? (
            <p className="font-mono text-xs text-text-2">{facts.join(' / ')}</p>
          ) : null}
          <Link
            href={careersPath(organization.slug)}
            className="hm-nudge inline-flex items-center gap-2 text-sm text-brand-text underline decoration-brand-mark/60 underline-offset-4 hover:decoration-brand-mark"
          >
            {t('allRoles', { count: total, org: organization.name })}
            <Icon name="arrowRight" />
          </Link>
        </HudFrame>
        {more.length > 0 ? (
          <div className="min-w-0 space-y-4">
            <h2 className="font-condensed text-2xl font-semibold">
              {t('moreRoles', { org: organization.name })}
            </h2>
            <ul className="border-t border-border [&>li:last-child_article]:border-b-0">
              {more.map((job) => (
                <li key={job.id}>
                  {/* Como en la lista: si todas se publicaron el mismo día, sin fecha por fila. */}
                  <JobRow
                    slug={organization.slug}
                    job={job}
                    idPrefix="more"
                    showDate={!stats.sameDay}
                  />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
