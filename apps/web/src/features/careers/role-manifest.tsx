'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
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
import type { JobCategory, PublicJobSummary, WorkplaceType } from '@hiremind/shared';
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
  type SearchJob,
  type SearchLabels,
} from '@/lib/careers/filters';
import { formatLocation } from '@/lib/careers/posting';
import { JobCard } from './job-card';

export interface RoleManifestProps {
  readonly slug: string;
  readonly jobs: readonly PublicJobSummary[];
  /** Filtros iniciales ya reconciliados con la lista (reconcileManifestFilters), del servidor. */
  readonly initial: ManifestFilters;
  /** La URL traía un filtro que no existe en la lista: se reemplaza por la limpia al montar. */
  readonly staleQuery?: boolean;
  /**
   * Total de vacantes publicadas (la API trae solo las más recientes, con tope). Si supera la
   * lista, se avisa en vez de ocultar las demás en silencio.
   */
  readonly totalJobs?: number | undefined;
}

/** Vacantes mínimas por área para agrupar (con menos, la lista plana se lee mejor). */
export const GROUP_MIN = 3;

/** La cascada de entrada dura ~1 s con 9 tarjetas; después la clase se retira (no se repite). */
const STAGGER_MS = 1200;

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
 * Por defecto la lista es plana y de la más reciente a la más vieja: cada tarjeta ya lleva su área.
 * Solo se agrupa por área cuando paga (sin filtros y con al menos GROUP_MIN vacantes en CADA
 * área); con grupos de una o dos tarjetas la página se vuelve larga, con filas a medio llenar y
 * encabezados que repiten lo que dice cada tarjeta. Una sola lista estable (los encabezados son
 * elementos de la misma rejilla) conserva la identidad de las tarjetas al filtrar: no se vuelven
 * a montar ni a animar; la cascada de entrada solo se ve al cargar la página.
 */
export function RoleManifest({
  slug,
  jobs,
  initial,
  staleQuery = false,
  totalJobs,
}: RoleManifestProps) {
  const t = useTranslations('careers.manifest');
  const tc = useTranslations('careers.categories');
  const tl = useTranslations('careers.levels');
  const tw = useTranslations('careers.posting.workplace');
  const tp = useTranslations('careers.posting');
  const locale = useLocale();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const uid = useId();
  const [filters, setFilters] = useState<ManifestFilters>(initial);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Cascada de entrada solo en la primera pintura: filtrar no debe hacer parpadear resultados.
  const [entering, setEntering] = useState(true);
  const queryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const timer = setTimeout(() => {
      setEntering(false);
    }, STAGGER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  // La búsqueda mira los mismos textos que muestra la tarjeta, en el idioma de la página.
  const searchLabels = useMemo<SearchLabels>(
    () => ({
      category: (category: JobCategory) => tc(category),
      location: (job: SearchJob) => {
        const where = formatLocation(job.location, locale);
        if (where === null) return '';
        return job.workplaceType === 'REMOTE' ? tp('remoteFrom', { country: where }) : where;
      },
      workplace: (mode: WorkplaceType) => tw(mode),
    }),
    [tc, tp, tw, locale],
  );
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
    () => filterJobs(jobs, filters, searchLabels),
    [jobs, filters, searchLabels],
  );
  const filtering = isFiltering(filters);
  const groups = useMemo(() => {
    const map = new Map<JobCategory, PublicJobSummary[]>();
    for (const job of visible) map.set(job.category, [...(map.get(job.category) ?? []), job]);
    return CATEGORY_ORDER.flatMap((category) => {
      const items = map.get(category);
      return items ? [[category, items] as const] : [];
    });
  }, [visible]);
  const flat = useMemo(() => byNewest(visible), [visible]);
  const grouped =
    !filtering && groups.length > 1 && groups.every(([, items]) => items.length >= GROUP_MIN);
  // Una sola rejilla para ambos modos: en agrupado, cada encabezado ocupa una fila completa.
  const rows: readonly GridRow[] = grouped
    ? groups.flatMap(([category, items]) => [
        { kind: 'group' as const, category, count: items.length },
        ...items.map((job) => ({ kind: 'job' as const, job })),
      ])
    : flat.map((job) => ({ kind: 'job' as const, job }));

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
      const counts = facetCounts(jobs, filters, facet.key, searchLabels);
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
                  <>
                    <span
                      aria-hidden
                      className="inline-flex h-5 min-w-5 items-center justify-center bg-amber px-1 font-mono text-[0.6875rem] font-medium tabular-nums text-on-amber"
                    >
                      {activeCount}
                    </span>
                    <span className="sr-only"> ({t('selectedCount', { count: activeCount })})</span>
                  </>
                ) : null}
              </button>
            </>
          ) : null}
        </div>

        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
          <p role="status" className="label-mono text-text-3">
            {filtering
              ? t('showing', { count: visible.length, total: jobs.length })
              : t('showingAll', { count: jobs.length })}
            {visible.length > 1 ? (
              <span className="text-text-3"> · {grouped ? t('byArea') : t('newestFirst')}</span>
            ) : null}
            {totalJobs !== undefined && totalJobs > jobs.length ? (
              <span className="text-text-3">
                {' '}
                · {t('capped', { shown: jobs.length, total: totalJobs })}
              </span>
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
      ) : (
        <ul
          className={cn(
            'grid gap-3 md:grid-cols-2',
            // Filas iguales en la lista plana; con encabezados, cada fila mide lo suyo.
            !grouped && 'auto-rows-fr',
            entering && 'hm-stagger',
          )}
        >
          {rows.map((row) =>
            row.kind === 'group' ? (
              <li
                key={`group-${row.category}`}
                className="col-span-full flex items-baseline gap-3 border-b border-border pb-2 pt-6 first:pt-0"
              >
                <h3 className="flex items-baseline gap-3">
                  <CategoryMark code={CATEGORY_CODE[row.category]} label={tc(row.category)} />
                  <span className="font-mono text-xs tabular-nums text-text-3">
                    {t('groupCount', { count: row.count })}
                  </span>
                </h3>
              </li>
            ) : (
              <ViewTransition key={row.job.id}>
                {/* data-reveal: las tarjetas de más abajo aparecen al llegar (ScrollReveal). */}
                <li data-reveal="card" className="min-w-0">
                  <JobCard
                    slug={slug}
                    job={row.job}
                    headingLevel={grouped ? 4 : 3}
                    showCategory={!grouped}
                  />
                </li>
              </ViewTransition>
            ),
          )}
        </ul>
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
                          : option.count === 0
                            ? 'border-border text-text-3 hover:border-control'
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
        <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-border bg-panel px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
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

type GridRow =
  | { readonly kind: 'group'; readonly category: JobCategory; readonly count: number }
  | { readonly kind: 'job'; readonly job: PublicJobSummary };
