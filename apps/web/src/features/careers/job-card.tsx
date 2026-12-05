import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ViewTransition } from 'react';
import type { PublicJobSummary } from '@hiremind/shared';
import { CategoryMark, cn, Icon, LevelTicks } from '@hiremind/ui';
import { careersPath } from '@/lib/careers/paths';
import { CATEGORY_CODE, LEVEL_STEP, WORKPLACE_ICON } from '@/lib/careers/filters';
import { formatLocation } from '@/lib/careers/posting';

/** Etiquetas de stack visibles en la tarjeta desde sm; el resto se resume en "+N". */
export const CARD_STACK_MAX = 4;
/** En pantallas angostas (y embeds estrechos) caben menos: la cuarta se oculta y "+N" la cuenta. */
export const CARD_STACK_MAX_NARROW = 3;

export interface JobCardProps {
  readonly slug: string;
  readonly job: PublicJobSummary;
  /** Abre la vacante en otra pestaña (la versión insertable en otros sitios). */
  readonly external?: boolean | undefined;
  /** Nivel del título según la jerarquía de la página (h3 bajo un grupo, h2 en lista plana). */
  readonly headingLevel?: 2 | 3 | 4 | undefined;
  /** Muestra el área (se oculta bajo un encabezado de grupo que ya la dice). */
  readonly showCategory?: boolean | undefined;
}

/**
 * Tarjeta de vacante: TODAS iguales en estructura y alto, y cortan en el mismo sitio a cualquier
 * ancho:
 * - cabecera: área, idioma de la entrevista y fecha;
 * - título (hasta dos líneas) y resumen (dos líneas reservadas);
 * - bloque inferior pegado al pie (mt-auto): una sola fila de stack (cada etiqueta se trunca y
 *   "+N" queda siempre visible, nunca se recorta nada en silencio) y dos líneas fijas de datos:
 *   nivel, modalidad y contrato en la primera; la ubicación sola en la segunda, con la flecha.
 * El enlace está en el título y se estira a toda la tarjeta, así el nombre accesible es corto
 * (solo el puesto) y el resto se lee como contenido. Sin hooks de cliente: sirve en el servidor
 * (embed) y en el cliente (manifiesto con filtros).
 */
export function JobCard({
  slug,
  job,
  external = false,
  headingLevel = 3,
  showCategory = true,
}: JobCardProps) {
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
  const hiddenWide = job.stack.length - shown.length;
  const hiddenNarrow = job.stack.length - Math.min(job.stack.length, CARD_STACK_MAX_NARROW);
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 4 ? 'h4' : 'h3';
  const href = careersPath(slug, job.id);

  return (
    <article
      className={cn(
        'hm-job-card group relative flex h-full min-h-[17rem] flex-col border border-border bg-background/70 p-5',
        // La transición (color y elevación) vive en .hm-job-card (base.css).
        'hover:border-control hover:bg-panel',
        'has-[:focus-visible]:border-ring has-[:focus-visible]:bg-panel',
      )}
    >
      <div className="flex min-h-6 items-center justify-between gap-3">
        {showCategory ? (
          // Mismo nombre que en la ficha: el área "viaja" con el título al abrir la vacante.
          <ViewTransition name={`careers-cat-${job.id}`}>
            <CategoryMark code={CATEGORY_CODE[job.category]} label={tc(job.category)} />
          </ViewTransition>
        ) : (
          <span />
        )}
        <span className="flex shrink-0 items-center gap-2.5 font-mono text-xs uppercase tabular-nums text-text-3">
          <span>
            <span aria-hidden className="text-text-2">
              {job.language}
            </span>
            <span className="sr-only">
              {t('language')}: {tlang(job.language)}.
            </span>
          </span>
          <span aria-hidden className="h-3 w-px bg-border" />
          <span>
            <span className="sr-only">{t('posted')} </span>
            <time dateTime={job.postedAt}>{posted}</time>
          </span>
        </span>
      </div>

      <Heading className="mt-3 line-clamp-2 text-balance font-condensed text-xl font-medium leading-tight text-foreground sm:text-[1.375rem]">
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

      <p className="mt-2 line-clamp-2 min-h-[2lh] text-sm leading-relaxed text-text-2">
        {job.excerpt}
      </p>

      <div className="mt-auto space-y-3 pt-4">
        {job.stack.length > 0 ? (
          <ul
            aria-label={t('stack')}
            className="flex h-6 min-w-0 flex-nowrap gap-1.5 overflow-hidden"
          >
            {shown.map((item, index) => (
              <li
                key={item}
                className={cn(
                  'inline-flex h-6 min-w-0 max-w-[10rem] shrink items-center border border-border px-2 font-mono text-xs text-text-2',
                  index >= CARD_STACK_MAX_NARROW && 'max-sm:hidden',
                )}
              >
                <span className="truncate">{item}</span>
              </li>
            ))}
            {hiddenNarrow > 0 ? (
              <li
                className={cn(
                  'inline-flex h-6 shrink-0 items-center px-1 font-mono text-xs text-text-3',
                  hiddenWide === 0 && 'sm:hidden',
                )}
              >
                <span aria-hidden className="sm:hidden">
                  +{hiddenNarrow}
                </span>
                <span className="sr-only sm:hidden">{t('moreStack', { count: hiddenNarrow })}</span>
                {hiddenWide > 0 ? (
                  <>
                    <span aria-hidden className="max-sm:hidden">
                      +{hiddenWide}
                    </span>
                    <span className="max-sm:hidden sr-only">
                      {t('moreStack', { count: hiddenWide })}
                    </span>
                  </>
                ) : null}
              </li>
            ) : null}
          </ul>
        ) : (
          <div aria-hidden className="h-6" />
        )}

        <div className="relative border-t border-border pt-3">
          <dl className="grid min-h-[2.875rem] grid-cols-[auto_auto_minmax(0,1fr)] content-start items-center gap-x-4 gap-y-1.5 text-sm text-text-2">
            <div className="flex items-center">
              <dt className="sr-only">{t('level')}</dt>
              <dd>
                <LevelTicks level={LEVEL_STEP[job.level]} text={tl(job.level)} />
              </dd>
            </div>
            {job.workplaceType !== null ? (
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <dt className="sr-only">{tp('workplaceLabel')}</dt>
                <dd className="flex items-center gap-1.5">
                  <Icon
                    name={WORKPLACE_ICON[job.workplaceType]}
                    size={14}
                    className="text-text-3"
                  />
                  {tp(`workplace.${job.workplaceType}`)}
                </dd>
              </div>
            ) : null}
            {job.employmentType !== null ? (
              <div className="flex min-w-0 items-center gap-1.5">
                <dt className="sr-only">{tp('employmentLabel')}</dt>
                <dd className="flex min-w-0 items-center gap-1.5">
                  <Icon name="briefcase" size={14} className="shrink-0 text-text-3" />
                  <span className="truncate">{tp(`employment.${job.employmentType}`)}</span>
                </dd>
              </div>
            ) : null}
            {location !== null ? (
              <div className="col-span-full flex min-w-0 items-center gap-1.5 pr-7">
                <dt className="sr-only">{tp('locationLabel')}</dt>
                <dd className="flex min-w-0 items-center gap-1.5">
                  <Icon name="mapPin" size={14} className="shrink-0 text-text-3" />
                  <span className="truncate">
                    {job.workplaceType === 'REMOTE'
                      ? tp('remoteFrom', { country: location })
                      : location}
                  </span>
                </dd>
              </div>
            ) : null}
          </dl>
          <Icon
            name={external ? 'external' : 'arrowUpRight'}
            size={18}
            className="hm-job-card-arrow absolute bottom-0.5 right-0 text-text-3"
          />
        </div>
      </div>
    </article>
  );
}
