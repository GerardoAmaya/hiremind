'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  startTransition,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  ViewTransition,
} from 'react';
import type { JobCategory, PublicJobSummary } from '@hiremind/shared';
import {
  Button,
  CategoryMark,
  cn,
  FilterMenu,
  FilterToken,
  Icon,
  Modal,
  SearchInput,
} from '@hiremind/ui';
import {
  activeFilterCount,
  availableFacets,
  byNewest,
  CATEGORY_CODE,
  CATEGORY_ORDER,
  cleanQuery,
  EMPTY_FILTERS,
  facetCounts,
  filterJobs,
  isFiltering,
  LEVEL_ORDER,
  manifestQuery,
  parseManifestFilters,
  reconcileManifestFilters,
  toggleValue,
  WORKPLACE_ORDER,
  type FacetKey,
  type ManifestFilters,
} from '@/lib/careers/filters';
import { JobCard } from './job-card';

export interface RoleManifestProps {
  readonly slug: string;
  readonly jobs: readonly PublicJobSummary[];
  /** Filtros iniciales ya reconciliados con la lista (reconcileManifestFilters), del servidor. */
  readonly initial: ManifestFilters;
  /** La URL traía un filtro que no existe en la lista: se reemplaza por la limpia al montar. */
  readonly staleQuery?: boolean;
}

/** Espera antes de escribir la búsqueda en la URL (la lista se filtra al instante igual). */
const QUERY_URL_DELAY_MS = 300;

const sameFilters = (a: ManifestFilters, b: ManifestFilters) =>
  manifestQuery(a) === manifestQuery(b);

/**
 * Vacantes de la empresa con una barra de filtros única: búsqueda ("/" la enfoca), facetas de
 * selección múltiple (Área, Nivel, Modalidad) con conteos cruzados, fichas de filtros activos y
 * "Limpiar". En móvil, las facetas viven en una hoja inferior. Todo se sincroniza con la URL
 * (compartible; atrás y adelante funcionan) y el estado inicial llega del servidor.
 *
 * Sin filtros, las tarjetas se agrupan por área (vista de conjunto); con cualquier filtro o
 * búsqueda, la lista es plana y de la más reciente a la más vieja (los encabezados de grupo ya no
 * ayudan cuando se está buscando algo concreto).
 */
export function RoleManifest({ slug, jobs, initial, staleQuery = false }: RoleManifestProps) {
  const t = useTranslations('careers.manifest');
  const tc = useTranslations('careers.categories');
  const tl = useTranslations('careers.levels');
  const tw = useTranslations('careers.posting.workplace');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const uid = useId();
  const [filters, setFilters] = useState<ManifestFilters>(initial);
  const [sheetOpen, setSheetOpen] = useState(false);
  const queryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const categoryLabel = useCallback((category: JobCategory) => tc(category), [tc]);
  const facets = useMemo(() => availableFacets(jobs), [jobs]);

  const writeUrl = useCallback(
    (next: ManifestFilters, mode: 'push' | 'replace') => {
      const qs = manifestQuery(next);
      const url = qs ? `${pathname}?${qs}` : pathname;
      // History API nativa: Next sincroniza useSearchParams sin pedir otra vez la página.
      if (mode === 'push') window.history.pushState(null, '', url);
      else window.history.replaceState(null, '', url);
    },
    [pathname],
  );

  // Atrás / adelante (o un link interno): la URL manda y el estado la sigue. Se ajusta durante el
  // render (no en un efecto) para no pintar un cuadro con los filtros viejos.
  const urlKey = searchParams.toString();
  const [syncedUrl, setSyncedUrl] = useState<string | null>(null);
  if (syncedUrl !== urlKey) {
    setSyncedUrl(urlKey);
    const fromUrl = reconcileManifestFilters(
      parseManifestFilters(new URLSearchParams(urlKey)),
      jobs,
    ).filters;
    if (!sameFilters(filters, fromUrl)) setFilters(fromUrl);
  }

  // Un link con un filtro que no existe aquí: la URL vuelve a la que de verdad se muestra.
  useEffect(() => {
    if (staleQuery) writeUrl(initial, 'replace');
  }, [staleQuery, initial, writeUrl]);

  useEffect(
    () => () => {
      clearTimeout(queryTimer.current);
    },
    [],
  );

  const applyFacets = (next: ManifestFilters) => {
    clearTimeout(queryTimer.current);
    startTransition(() => {
      setFilters(next);
    });
    writeUrl(next, 'push');
  };

  const applyQuery = (value: string) => {
    const next = { ...filters, q: cleanQuery(value) };
    setFilters(next);
    clearTimeout(queryTimer.current);
    queryTimer.current = setTimeout(() => {
      writeUrl({ ...next, q: next.q.trim() }, 'replace');
    }, QUERY_URL_DELAY_MS);
  };

  const toggle = (facet: FacetKey, value: string) => {
    if (facet === 'categories') {
      const order = CATEGORY_ORDER as readonly string[];
      if (!order.includes(value)) return;
      applyFacets({
        ...filters,
        categories: toggleValue(filters.categories, value as JobCategory, CATEGORY_ORDER),
      });
    } else if (facet === 'levels') {
      const found = LEVEL_ORDER.find((level) => level === value);
      if (found)
        applyFacets({ ...filters, levels: toggleValue(filters.levels, found, LEVEL_ORDER) });
    } else {
      const found = WORKPLACE_ORDER.find((mode) => mode === value);
      if (found) {
        applyFacets({
          ...filters,
          workplaces: toggleValue(filters.workplaces, found, WORKPLACE_ORDER),
        });
      }
    }
  };

  const clearFacet = (facet: FacetKey) => {
    applyFacets({ ...filters, [facet]: [] });
  };
  const clearAll = () => {
    applyFacets(EMPTY_FILTERS);
  };

  const visible = useMemo(
    () => filterJobs(jobs, filters, categoryLabel),
    [jobs, filters, categoryLabel],
  );
  const filtering = isFiltering(filters);
  const grouped = !filtering && facets.categories.length > 1;
  const groups = useMemo(() => {
    const map = new Map<JobCategory, PublicJobSummary[]>();
    for (const job of visible) map.set(job.category, [...(map.get(job.category) ?? []), job]);
    return CATEGORY_ORDER.flatMap((category) => {
      const items = map.get(category);
      return items ? [[category, items] as const] : [];
    });
  }, [visible]);
  const flat = useMemo(() => byNewest(visible), [visible]);

  if (jobs.length === 0) {
    return (
      <div className="border border-dashed border-control px-6 py-14 text-center">
        <p className="font-condensed text-2xl font-medium">{t('emptyTitle')}</p>
        <p className="mx-auto mt-2 max-w-md text-text-2">{t('emptyBody')}</p>
      </div>
    );
  }

  const facetDefs = [
    {
      key: 'categories' as const,
      label: t('facetCategory'),
      options: facets.categories.map((value) => ({ value, label: tc(value) })),
      selected: filters.categories as readonly string[],
    },
    {
      key: 'levels' as const,
      label: t('facetLevel'),
      options: facets.levels.map((value) => ({ value, label: tl(value) })),
      selected: filters.levels as readonly string[],
    },
    {
      key: 'workplaces' as const,
      label: t('facetWorkplace'),
      options: facets.workplaces.map((value) => ({ value, label: tw(value) })),
      selected: filters.workplaces as readonly string[],
    },
  ]
    // Una faceta con una sola opción no filtra nada útil (y sin datos de modalidad, no existe).
    .filter((facet) => facet.options.length > 1 || facet.selected.length > 0)
    .map((facet) => {
      const counts = facetCounts(jobs, filters, facet.key, categoryLabel);
      return {
        ...facet,
        options: facet.options.map((option) => ({
          ...option,
          count: counts.get(option.value) ?? 0,
        })),
      };
    });

  const tokens = facetDefs.flatMap((facet) =>
    facet.options
      .filter((option) => facet.selected.includes(option.value))
      .map((option) => ({ facet, option })),
  );
  const activeCount = activeFilterCount(filters);

  return (
    <div className="space-y-5">
      <search aria-label={t('toolbarLabel')} className="space-y-3">
        <div className="flex items-stretch border border-control bg-panel">
          <SearchInput
            id={`${uid}-q`}
            label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
            clearLabel={t('clearSearch')}
            shortcut="/"
            value={filters.q}
            onValueChange={applyQuery}
            className="min-w-0 flex-1"
          />
          {facetDefs.length > 0 ? (
            <>
              <div className="hidden md:flex">
                {facetDefs.map((facet) => (
                  <FilterMenu
                    key={facet.key}
                    label={facet.label}
                    options={facet.options}
                    selected={facet.selected}
                    onToggle={(value) => {
                      toggle(facet.key, value);
                    }}
                    onClear={() => {
                      clearFacet(facet.key);
                    }}
                    clearLabel={t('clearFacet')}
                    selectedLabel={(count) => t('selectedCount', { count })}
                    className="border-l border-border"
                  />
                ))}
              </div>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={sheetOpen}
                onClick={() => {
                  setSheetOpen(true);
                }}
                className="inline-flex min-h-11 items-center gap-2 border-l border-border px-3.5 text-sm text-text-2 hover:text-foreground md:hidden"
              >
                <Icon name="sliders" size={16} />
                <span className="label-mono">{t('filters')}</span>
                {activeCount > 0 ? (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center bg-amber px-1 font-mono text-[0.6875rem] font-medium tabular-nums text-on-amber">
                    {activeCount}
                    <span className="sr-only">, {t('selectedCount', { count: activeCount })}</span>
                  </span>
                ) : null}
              </button>
            </>
          ) : null}
        </div>

        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
          <p role="status" className="label-mono text-text-3">
            {t('showing', { count: visible.length, total: jobs.length })}
            {filtering && visible.length > 1 ? (
              <span className="text-text-3"> · {t('newestFirst')}</span>
            ) : null}
          </p>
          {tokens.length > 0 ? (
            <ul aria-label={t('activeFilters')} className="flex flex-wrap items-center gap-1.5">
              {tokens.map(({ facet, option }) => (
                <li key={`${facet.key}-${option.value}`}>
                  <FilterToken
                    label={option.label}
                    facet={facet.label}
                    removeLabel={t('removeFilter')}
                    onRemove={() => {
                      toggle(facet.key, option.value);
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {filtering ? (
            <button
              type="button"
              onClick={clearAll}
              className="text-sm text-text-2 underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-amber"
            >
              {t('clearAll')}
            </button>
          ) : null}
        </div>
      </search>

      {visible.length === 0 ? (
        <div className="border border-dashed border-control px-6 py-12 text-center">
          <Icon name="searchX" size={28} className="mx-auto text-text-3" />
          <p className="mt-3 font-condensed text-xl font-medium">{t('noMatchTitle')}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-2">{t('noMatchBody')}</p>
          <Button variant="outline" size="sm" className="mt-4" onClick={clearAll}>
            {t('clearFilters')}
          </Button>
        </div>
      ) : grouped ? (
        <div className="space-y-10">
          {groups.map(([category, items]) => (
            <section key={category} aria-labelledby={`${uid}-group-${category}`}>
              <h3
                id={`${uid}-group-${category}`}
                className="mb-3 flex items-baseline gap-3 border-b border-border pb-2"
              >
                <CategoryMark code={CATEGORY_CODE[category]} label={tc(category)} />
                <span className="font-mono text-xs tabular-nums text-text-3">
                  {t('groupCount', { count: items.length })}
                </span>
              </h3>
              <CardGrid slug={slug} jobs={items} headingLevel={4} />
            </section>
          ))}
        </div>
      ) : (
        <CardGrid slug={slug} jobs={flat} headingLevel={3} />
      )}

      <Modal
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
        }}
        labelledBy={`${uid}-sheet-title`}
        placement="sheet"
      >
        <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-4">
          <h2 id={`${uid}-sheet-title`} className="font-condensed text-xl font-medium">
            {t('filtersTitle')}
          </h2>
          <button
            type="button"
            onClick={() => {
              setSheetOpen(false);
            }}
            className="inline-flex size-10 items-center justify-center text-text-2 hover:text-foreground"
          >
            <Icon name="close" size={18} label={t('close')} />
          </button>
        </div>
        <div className="space-y-6 px-5 py-5">
          {facetDefs.map((facet) => (
            <fieldset key={facet.key} className="space-y-2.5">
              <legend className="label-mono mb-2.5 text-text-3">{facet.label}</legend>
              <div className="flex flex-wrap gap-2">
                {facet.options.map((option) => {
                  const pressed = facet.selected.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={pressed}
                      onClick={() => {
                        toggle(facet.key, option.value);
                      }}
                      className={cn(
                        'inline-flex min-h-11 items-center gap-2 border px-3.5 text-sm transition-colors duration-150',
                        pressed
                          ? 'border-amber bg-amber/12 text-foreground'
                          : 'border-border text-text-2 hover:border-control hover:text-foreground',
                      )}
                    >
                      {pressed ? <Icon name="check" size={14} className="text-amber-text" /> : null}
                      {option.label}
                      <span className="font-mono text-xs tabular-nums text-text-3">
                        {option.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-border bg-panel px-5 py-4">
          <Button variant="ghost" onClick={clearAll} disabled={!filtering}>
            {t('clearAll')}
          </Button>
          <Button
            onClick={() => {
              setSheetOpen(false);
            }}
          >
            {t('showResults', { count: visible.length })}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function CardGrid({
  slug,
  jobs,
  headingLevel,
}: {
  slug: string;
  jobs: readonly PublicJobSummary[];
  headingLevel: 3 | 4;
}) {
  return (
    <ul className="hm-stagger grid auto-rows-fr gap-3 md:grid-cols-2">
      {jobs.map((job) => (
        <ViewTransition key={job.id}>
          <li className="min-w-0">
            <JobCard slug={slug} job={job} headingLevel={headingLevel} />
          </li>
        </ViewTransition>
      ))}
    </ul>
  );
}
