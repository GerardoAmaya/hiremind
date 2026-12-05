'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  startTransition,
  useEffect,
  useMemo,
  useState,
  ViewTransition,
  type ReactNode,
} from 'react';
import type { JobLevel, PublicJobSummary, WorkplaceType } from '@hiremind/shared';
import { Button, CategoryMark, cn, Icon, LevelTicks, SegmentedControl, Tag } from '@hiremind/ui';
import { careersPath } from '@/lib/api/careers';
import {
  CATEGORY_CODE,
  LEVEL_STEP,
  manifestQuery,
  WORKPLACE_ICON,
  type ManifestFilters,
} from '@/lib/careers/filters';
import { formatLocation } from '@/lib/careers/posting';

export interface RoleManifestProps {
  readonly slug: string;
  readonly jobs: readonly PublicJobSummary[];
  /** Filtros iniciales ya reconciliados con la lista (reconcileManifestFilters). */
  readonly initial: ManifestFilters;
  /** La URL traía un filtro que no existe en la lista: se reemplaza por la limpia al montar. */
  readonly staleQuery?: boolean;
}

type LevelFilter = JobLevel | 'ALL';
type WorkplaceFilter = WorkplaceType | 'ALL';
const WORKPLACE_ORDER: readonly WorkplaceType[] = ['REMOTE', 'HYBRID', 'ONSITE'];

/**
 * Manifiesto de puestos: una lista de filas ricas (no una rejilla de tarjetas), agrupada por
 * categoría, con filtros instantáneos en el cliente sincronizados con la URL
 * (?category=&level=&workplace=).
 * Las filas se reordenan con View Transitions de React; sin soporte (o con movimiento reducido)
 * el cambio es directo.
 */
export function RoleManifest({ slug, jobs, initial, staleQuery = false }: RoleManifestProps) {
  const t = useTranslations('careers.manifest');
  const tc = useTranslations('careers.categories');
  const tl = useTranslations('careers.levels');
  const tw = useTranslations('careers.posting.workplace');
  const router = useRouter();
  const pathname = usePathname();
  const [filters, setFilters] = useState<ManifestFilters>(initial);

  const replaceUrl = (next: ManifestFilters) => {
    const qs = manifestQuery(next);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  // Un link con un filtro que no existe aquí: la URL vuelve a la que de verdad se muestra.
  useEffect(() => {
    if (!staleQuery) return;
    const qs = manifestQuery(initial);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [staleQuery, initial, pathname, router]);

  const categories = useMemo(() => {
    const counts = new Map<PublicJobSummary['category'], number>();
    for (const job of jobs) counts.set(job.category, (counts.get(job.category) ?? 0) + 1);
    return [...counts.entries()];
  }, [jobs]);

  // Solo las modalidades que alguna vacante declara (sin datos, no hay filtro de modalidad).
  const workplaces = useMemo(
    () => WORKPLACE_ORDER.filter((type) => jobs.some((job) => job.workplaceType === type)),
    [jobs],
  );

  const visible = jobs.filter(
    (job) =>
      (filters.category === null || job.category === filters.category) &&
      (filters.level === null || job.level === filters.level) &&
      (filters.workplace === null || job.workplaceType === filters.workplace),
  );
  const groups = useMemo(() => {
    const map = new Map<PublicJobSummary['category'], PublicJobSummary[]>();
    for (const job of visible) map.set(job.category, [...(map.get(job.category) ?? []), job]);
    return [...map.entries()];
  }, [visible]);

  const apply = (next: ManifestFilters) => {
    startTransition(() => {
      setFilters(next);
    });
    replaceUrl(next);
  };

  if (jobs.length === 0) {
    return (
      <div className="border border-dashed border-control px-6 py-14 text-center">
        <p className="font-condensed text-2xl font-medium">{t('emptyTitle')}</p>
        <p className="mx-auto mt-2 max-w-md text-text-2">{t('emptyBody')}</p>
      </div>
    );
  }

  const levelOptions: { value: LevelFilter; label: string }[] = [
    { value: 'ALL', label: t('allLevels') },
    { value: 'JUNIOR', label: tl('JUNIOR') },
    { value: 'MID', label: tl('MID') },
    { value: 'SENIOR', label: tl('SENIOR') },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-y border-border py-4 lg:flex-row lg:items-end lg:justify-between">
        <div role="group" aria-label={t('categoryFilter')} className="flex flex-wrap gap-1.5">
          <FilterChip
            pressed={filters.category === null}
            onClick={() => {
              apply({ ...filters, category: null });
            }}
          >
            {t('allCategories')} <span className="text-text-3">{jobs.length}</span>
          </FilterChip>
          {categories.map(([category, count]) => (
            <FilterChip
              key={category}
              pressed={filters.category === category}
              onClick={() => {
                apply({ ...filters, category: filters.category === category ? null : category });
              }}
            >
              {tc(category)} <span className="text-text-3">{count}</span>
            </FilterChip>
          ))}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          {workplaces.length > 0 ? (
            <SegmentedControl<WorkplaceFilter>
              name="careers-workplace"
              legend={t('workplaceFilter')}
              hideLegend
              size="sm"
              orientation="grid"
              options={[
                { value: 'ALL', label: t('allWorkplaces') },
                ...workplaces.map((value) => ({ value, label: tw(value) })),
              ]}
              value={filters.workplace ?? 'ALL'}
              onChange={(value) => {
                apply({ ...filters, workplace: value === 'ALL' ? null : value });
              }}
            />
          ) : null}
          <SegmentedControl<LevelFilter>
            name="careers-level"
            legend={t('levelFilter')}
            hideLegend
            size="sm"
            orientation="grid"
            options={levelOptions}
            value={filters.level ?? 'ALL'}
            onChange={(value) => {
              apply({ ...filters, level: value === 'ALL' ? null : value });
            }}
          />
        </div>
      </div>

      <p role="status" className="text-sm text-text-3">
        {t('showing', { count: visible.length, total: jobs.length })}
      </p>

      {visible.length === 0 ? (
        <div className="border border-dashed border-control px-6 py-12 text-center">
          <p className="font-condensed text-xl font-medium">{t('noMatchTitle')}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => {
              apply({ category: null, level: null, workplace: null });
            }}
          >
            {t('clearFilters')}
          </Button>
        </div>
      ) : (
        <div className="hm-stagger space-y-10">
          {groups.map(([category, items]) => (
            <section key={category} aria-labelledby={`careers-group-${category}`}>
              <h3
                id={`careers-group-${category}`}
                className="mb-2 flex items-baseline gap-3 border-b border-border pb-2"
              >
                <CategoryMark code={CATEGORY_CODE[category]} label={tc(category)} />
                <span className="font-mono text-xs tabular-nums text-text-3">
                  {t('groupCount', { count: items.length })}
                </span>
              </h3>
              <ul className="divide-y divide-border">
                {items.map((job, index) => (
                  <ViewTransition key={job.id}>
                    <li>
                      <ManifestRow slug={slug} job={job} featured={index === 0} />
                    </li>
                  </ViewTransition>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterChip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-9 items-center gap-2 border px-3 text-sm transition-colors duration-150',
        pressed
          ? 'border-amber bg-amber/12 text-foreground'
          : 'border-border text-text-2 hover:border-control hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

function ManifestRow({
  slug,
  job,
  featured,
}: {
  slug: string;
  job: PublicJobSummary;
  featured: boolean;
}) {
  const t = useTranslations('careers.manifest');
  const tl = useTranslations('careers.levels');
  const tlang = useTranslations('careers.languages');
  const tp = useTranslations('careers.posting');
  const locale = useLocale();
  const format = useFormatter();
  const posted = format.dateTime(new Date(job.postedAt), { day: 'numeric', month: 'short' });
  const location = formatLocation(job.location, locale);
  const hasFacts = job.workplaceType !== null || job.employmentType !== null || location !== null;
  return (
    <Link
      href={careersPath(slug, job.id)}
      className={cn(
        'hm-manifest-row group grid gap-x-6 gap-y-3 px-4 transition-colors duration-150 hover:bg-panel/80 focus-visible:bg-panel/80',
        'md:grid-cols-[minmax(0,1fr)_8.5rem_4.5rem_5rem_1.25rem] md:items-center',
        featured ? 'py-6' : 'py-4',
      )}
    >
      <span className="min-w-0 space-y-1.5">
        <ViewTransition name={`careers-job-${job.id}`}>
          <span
            className={cn(
              'block font-condensed font-medium leading-tight text-foreground',
              featured ? 'text-2xl sm:text-3xl' : 'text-xl',
            )}
          >
            {job.title}
          </span>
        </ViewTransition>
        <span
          className={cn(
            'block max-w-[68ch] text-sm text-text-2',
            featured ? 'line-clamp-3' : 'line-clamp-1 max-md:hidden',
          )}
        >
          {job.excerpt}
        </span>
        {hasFacts ? (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-2">
            {job.workplaceType !== null ? (
              <span className="inline-flex items-center gap-1.5">
                <Icon name={WORKPLACE_ICON[job.workplaceType]} size={14} className="text-text-3" />
                <span className="sr-only">{tp('workplaceLabel')}: </span>
                {tp(`workplace.${job.workplaceType}`)}
              </span>
            ) : null}
            {job.employmentType !== null ? (
              <span className="inline-flex items-center gap-1.5">
                <Icon name="briefcase" size={14} className="text-text-3" />
                <span className="sr-only">{tp('employmentLabel')}: </span>
                {tp(`employment.${job.employmentType}`)}
              </span>
            ) : null}
            {location !== null ? (
              <span className="inline-flex items-center gap-1.5">
                <Icon name="mapPin" size={14} className="text-text-3" />
                <span className="sr-only">{tp('locationLabel')}: </span>
                {job.workplaceType === 'REMOTE'
                  ? tp('remoteFrom', { country: location })
                  : location}
              </span>
            ) : null}
          </span>
        ) : null}
        {featured && job.stack.length > 0 ? (
          <span className="flex flex-wrap gap-1.5 pt-1">
            {job.stack.slice(0, 6).map((item) => (
              <span
                key={item}
                className="border border-border px-2 py-0.5 font-mono text-xs text-text-2"
              >
                {item}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      <span className="flex flex-wrap items-center gap-x-5 gap-y-2 md:contents">
        <LevelTicks level={LEVEL_STEP[job.level]} text={tl(job.level)} />
        <span>
          <Tag className="normal-case">{job.language.toUpperCase()}</Tag>
          <span className="sr-only">{tlang(job.language)}</span>
        </span>
        <span className="font-mono text-xs tabular-nums text-text-3">
          <span className="sr-only">{t('posted')} </span>
          {posted}
        </span>
      </span>
      <Icon
        name="arrowUpRight"
        size={18}
        className="hm-manifest-arrow hidden text-text-3 group-hover:text-amber-text md:block"
      />
    </Link>
  );
}
