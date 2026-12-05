import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ViewTransition } from 'react';
import type { PublicJobSummary } from '@hiremind/shared';
import { CategoryMark, cn, Icon, LevelTicks } from '@hiremind/ui';
import { careersPath } from '@/lib/api/careers';
import { CATEGORY_CODE, LEVEL_STEP, WORKPLACE_ICON } from '@/lib/careers/filters';
import { formatLocation } from '@/lib/careers/posting';

/** Etiquetas de stack visibles en la tarjeta; el resto se resume en "+N". */
export const CARD_STACK_MAX = 4;

export interface JobCardProps {
  readonly slug: string;
  readonly job: PublicJobSummary;
  /** Abre la vacante en otra pestaña (la versión insertable en otros sitios). */
  readonly external?: boolean | undefined;
  /** Nivel del título según la jerarquía de la página (h3 bajo un grupo, h2 en lista plana). */
  readonly headingLevel?: 2 | 3 | 4 | undefined;
}

/**
 * Tarjeta de vacante: TODAS iguales en estructura y alto (área y fecha, título en dos líneas,
 * resumen en dos líneas, hasta 4 etiquetas de stack y una fila de datos con la flecha). El enlace
 * está en el título y se estira a toda la tarjeta, así el nombre accesible es corto (solo el
 * puesto) y el resto se lee como contenido. Sin hooks de cliente: sirve en el servidor (embed) y
 * en el cliente (manifiesto con filtros).
 */
export function JobCard({ slug, job, external = false, headingLevel = 3 }: JobCardProps) {
  const t = useTranslations('careers.manifest');
  const tc = useTranslations('careers.categories');
  const tl = useTranslations('careers.levels');
  const tlang = useTranslations('careers.languages');
  const tp = useTranslations('careers.posting');
  const locale = useLocale();
  const format = useFormatter();
  const posted = format.dateTime(new Date(job.postedAt), { day: '2-digit', month: 'short' });
  const location = formatLocation(job.location, locale);
  const shown = job.stack.slice(0, CARD_STACK_MAX);
  const hidden = job.stack.length - shown.length;
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 4 ? 'h4' : 'h3';
  const href = careersPath(slug, job.id);

  return (
    <article
      className={cn(
        'hm-job-card group relative flex h-full min-h-[16.5rem] flex-col gap-3 border border-border bg-background/70 p-5',
        'transition-colors duration-150 hover:border-control hover:bg-panel',
        'has-[:focus-visible]:border-ring has-[:focus-visible]:bg-panel',
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <CategoryMark code={CATEGORY_CODE[job.category]} label={tc(job.category)} />
        <span className="font-mono text-xs uppercase tabular-nums text-text-3">
          <span className="sr-only">{t('posted')} </span>
          <time dateTime={job.postedAt}>{posted}</time>
        </span>
      </div>

      <Heading className="line-clamp-2 min-h-[2lh] text-balance font-condensed text-xl font-medium leading-tight text-foreground sm:text-[1.375rem]">
        <Link
          href={href}
          {...(external ? { target: '_blank', rel: 'noopener', prefetch: false } : {})}
          className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
        >
          <ViewTransition name={`careers-job-${job.id}`}>
            <span>{job.title}</span>
          </ViewTransition>
          {external ? <span className="sr-only"> ({t('newTab')})</span> : null}
        </Link>
      </Heading>

      <p className="line-clamp-2 min-h-[2lh] text-sm leading-relaxed text-text-2">{job.excerpt}</p>

      <ul aria-label={t('stack')} className="flex h-6 flex-wrap gap-1.5 overflow-hidden">
        {shown.map((item) => (
          <li
            key={item}
            className="inline-flex h-6 items-center border border-border px-2 font-mono text-xs text-text-2"
          >
            {item}
          </li>
        ))}
        {hidden > 0 ? (
          <li className="inline-flex h-6 items-center px-1 font-mono text-xs text-text-3">
            <span aria-hidden>+{hidden}</span>
            <span className="sr-only">{t('moreStack', { count: hidden })}</span>
          </li>
        ) : null}
      </ul>

      <div className="mt-auto flex items-end justify-between gap-4 border-t border-border pt-3">
        <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-text-2">
          <div className="inline-flex items-center">
            <dt className="sr-only">{t('level')}</dt>
            <dd>
              <LevelTicks level={LEVEL_STEP[job.level]} text={tl(job.level)} />
            </dd>
          </div>
          {job.workplaceType !== null ? (
            <div className="inline-flex items-center gap-1.5">
              <dt className="sr-only">{tp('workplaceLabel')}</dt>
              <dd className="inline-flex items-center gap-1.5">
                <Icon name={WORKPLACE_ICON[job.workplaceType]} size={14} className="text-text-3" />
                {tp(`workplace.${job.workplaceType}`)}
              </dd>
            </div>
          ) : null}
          {location !== null ? (
            <div className="inline-flex min-w-0 items-center gap-1.5">
              <dt className="sr-only">{tp('locationLabel')}</dt>
              <dd className="inline-flex min-w-0 items-center gap-1.5">
                <Icon name="mapPin" size={14} className="text-text-3" />
                <span className="truncate">
                  {job.workplaceType === 'REMOTE'
                    ? tp('remoteFrom', { country: location })
                    : location}
                </span>
              </dd>
            </div>
          ) : null}
          {job.employmentType !== null ? (
            <div className="inline-flex items-center gap-1.5">
              <dt className="sr-only">{tp('employmentLabel')}</dt>
              <dd className="inline-flex items-center gap-1.5">
                <Icon name="briefcase" size={14} className="text-text-3" />
                {tp(`employment.${job.employmentType}`)}
              </dd>
            </div>
          ) : null}
          <div className="inline-flex items-center">
            <dt className="sr-only">{t('language')}</dt>
            <dd>
              <span
                aria-hidden
                className="label-mono inline-flex h-5 items-center border border-border px-1.5 leading-none text-text-2"
              >
                {job.language}
              </span>
              <span className="sr-only">{tlang(job.language)}</span>
            </dd>
          </div>
        </dl>
        <Icon
          name={external ? 'external' : 'arrowUpRight'}
          size={18}
          className="hm-job-card-arrow mb-0.5 text-text-3"
        />
      </div>
    </article>
  );
}
