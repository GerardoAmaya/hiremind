import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ViewTransition, type ReactNode } from 'react';
import type { PublicJobSummary } from '@hiremind/shared';
import { cn, Icon, LevelTicks } from '@hiremind/ui';
import { LEVEL_STEP } from '@/lib/careers/filters';
import { careersPath } from '@/lib/careers/paths';
import { formatShortLocation } from '@/lib/careers/posting';

/** Etiquetas de stack visibles en la fila (solo desde lg). */
export const ROW_STACK_MAX = 3;

export interface JobRowProps {
  readonly slug: string;
  readonly job: PublicJobSummary;
  /** Abre la vacante en otra pestaña (la versión insertable en otros sitios). */
  readonly external?: boolean | undefined;
  /** Nivel del título según la jerarquía de la página (h3 en lista plana, h4 bajo un grupo). */
  readonly headingLevel?: 2 | 3 | 4 | undefined;
  /** Muestra la fecha (se omite cuando todas las vacantes se publicaron el mismo día). */
  readonly showDate?: boolean | undefined;
  /** Etiqueta "Nuevo" (la decide newRoleIds: solo si distingue). */
  readonly isNew?: boolean | undefined;
  /** Prefijo del id de los datos (aria-describedby) si la misma vacante sale dos veces. */
  readonly idPrefix?: string | undefined;
}

/**
 * Fila de vacante del índice de careers. Un solo enlace (el título) estirado a toda la fila: el
 * nombre accesible es el puesto y los datos se leen como descripción (aria-describedby). Primera
 * línea, el título (con el mismo nombre de transición que el h1 de la ficha: viaja al abrirla);
 * segunda, los datos en mono: nivel, modalidad, ubicación, idioma de la entrevista, contrato y,
 * desde lg, hasta tres tecnologías. La flecha avanza al pasar o enfocar. Sin hooks de cliente:
 * sirve en el servidor (insertable, "más vacantes") y en el cliente (índice con filtros).
 */
export function JobRow({
  slug,
  job,
  external = false,
  headingLevel = 3,
  showDate = true,
  isNew = false,
  idPrefix = 'row',
}: JobRowProps) {
  const t = useTranslations('careers.manifest');
  const ti = useTranslations('careers.index');
  const tl = useTranslations('careers.levels');
  const tlang = useTranslations('careers.languages');
  const tp = useTranslations('careers.posting');
  const locale = useLocale();
  const format = useFormatter();
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 4 ? 'h4' : 'h3';
  const metaId = `${idPrefix}-${job.id}-meta`;
  const location = formatShortLocation(job.location, locale);
  const stack = job.stack.slice(0, ROW_STACK_MAX);

  const meta: { key: string; node: ReactNode }[] = [
    {
      key: 'level',
      node: (
        <>
          <span className="sr-only">{t('level')}: </span>
          <LevelTicks
            level={LEVEL_STEP[job.level]}
            text={tl(job.level)}
            className="[&>span:last-child]:text-xs"
          />
        </>
      ),
    },
  ];
  if (job.workplaceType !== null) {
    meta.push({ key: 'mode', node: tp(`workplace.${job.workplaceType}`) });
  }
  if (location !== null) meta.push({ key: 'where', node: location });
  meta.push({
    key: 'lang',
    node: (
      <>
        <span aria-hidden className="uppercase">
          {job.language}
        </span>
        <span className="sr-only">
          {t('language')}: {tlang(job.language)}
        </span>
      </>
    ),
  });
  if (job.employmentType !== null) {
    meta.push({ key: 'type', node: tp(`employment.${job.employmentType}`) });
  }
  if (showDate) {
    meta.push({
      key: 'date',
      node: (
        <>
          <span className="sr-only">{t('posted')} </span>
          <time dateTime={job.postedAt}>
            {format.dateTime(new Date(job.postedAt), { day: '2-digit', month: 'short' })}
          </time>
        </>
      ),
    });
  }

  return (
    <article
      className={cn(
        'hm-job-row grid min-h-16 grid-cols-[minmax(0,1fr)_1.5rem] items-start gap-x-4 border-b border-border px-3 py-4 sm:min-h-[4.75rem] sm:items-center sm:px-4 lg:gap-x-6',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring',
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <Heading className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[1.1875rem] font-medium leading-snug text-foreground">
          <Link
            href={careersPath(slug, job.id)}
            aria-describedby={metaId}
            {...(external ? { target: '_blank', rel: 'noopener', prefetch: false } : {})}
            className="line-clamp-2 text-balance after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
          >
            <ViewTransition name={`careers-job-${job.id}`}>
              <span>{job.title}</span>
            </ViewTransition>
            {external ? <span className="sr-only"> ({t('newTab')})</span> : null}
          </Link>
          {isNew ? (
            <span className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-brand-text">
              {ti('new')}
            </span>
          ) : null}
        </Heading>
        {/* Separadores al inicio de cada dato, en el hueco a su izquierda. La lista se corre a la
            izquierda el ancho de ese hueco y el contenedor la recorta: el separador del primer dato
            de cada línea queda fuera (nunca un "|" huérfano al envolver en móvil). */}
        <div className="overflow-hidden">
          <p
            id={metaId}
            className="-ml-3 flex flex-wrap items-center gap-y-1 font-mono text-xs text-text-2"
          >
            {meta.map((item) => (
              <span key={item.key} className="relative inline-flex items-center pl-3">
                <span
                  aria-hidden
                  className="absolute left-1.5 top-1/2 h-3 w-px -translate-y-1/2 bg-border"
                />
                {item.node}
              </span>
            ))}
            {stack.length > 0 ? (
              <span className="hidden items-center gap-1.5 pl-4 lg:inline-flex">
                <span className="sr-only">{t('stack')}: </span>
                {stack.map((item) => (
                  <span
                    key={item}
                    className="inline-flex h-5 max-w-[9rem] items-center border border-border px-1.5 text-[0.6875rem]"
                  >
                    <span className="truncate">{item}</span>
                  </span>
                ))}
              </span>
            ) : null}
          </p>
        </div>
      </div>
      <Icon
        name={external ? 'external' : 'arrowUpRight'}
        size={18}
        className="hm-job-row-arrow mt-1 text-text-2 sm:mt-0"
      />
    </article>
  );
}
