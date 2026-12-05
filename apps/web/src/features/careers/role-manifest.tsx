'use client';

import Link from 'next/link';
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
  type ReactNode,
} from 'react';
import type { JobCategory, PublicJobSummary, WorkplaceType } from '@hiremind/shared';
import {
  buttonVariants,
  cn,
  FilterMenu,
  FilterToken,
  HudFrame,
  Icon,
  Kbd,
  Modal,
  SearchInput,
} from '@hiremind/ui';
import {
  activeFilterCount,
  availableFacets,
  byNewest,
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
import { newRoleIds } from '@/lib/careers/stats';
import { Folio } from './folio';
import { JobRow } from './job-row';
import { RolePalette } from './role-palette';
import { useRememberListUrl } from './masthead-state';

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
  /** Nombre de la empresa (estado vacío). */
  readonly orgName?: string | undefined;
  /** A dónde lleva "Crea tu perfil" (perfil con sesión, "Entrar" sin ella). */
  readonly profileHref?: string | undefined;
  /** Sitio de la empresa ya validado (safeWebsite) y su dominio, para el estado vacío. */
  readonly website?: { readonly href: string; readonly host: string } | null | undefined;
  /** "Actualizado 05 dic" en el encabezado cuando todas se publicaron el mismo día. */
  readonly updatedLabel?: string | null | undefined;
}

/** La cascada de entrada dura menos de 0,5 s; después la clase se retira (no se repite). */
const STAGGER_MS = 700;

/** Espera antes de escribir la búsqueda en la URL (la lista se filtra al instante igual). */
const QUERY_URL_DELAY_MS = 300;

/**
 * Pestañas de área visibles en el riel (xl); con más áreas, las de menos vacantes van a "Más". Entre
 * lg y xl no caben junto a Nivel y Modalidad (se pisaban): ahí el área es un menú.
 */
export const AREA_TABS_MAX = 4;
const AREA_TABS_WITH_MORE = 3;

const sameFilters = (a: ManifestFilters, b: ManifestFilters) =>
  manifestQuery(a) === manifestQuery(b);

/** Conteo de dos cifras ("09"): el índice se lee como un folio. */
const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Índice de vacantes de la empresa (sección 01). Encabezado con el folio y el conteo (anunciado al
 * filtrar), un riel de filtros que se queda pegado bajo el masthead en escritorio (búsqueda con "/",
 * pestañas de área con conteos y menús de Nivel y Modalidad) y la paleta Cmd+K. En móvil, búsqueda
 * y una hoja inferior con las facetas. Todo se sincroniza con la URL (compartible; atrás y adelante
 * funcionan) y el estado inicial llega del servidor.
 *
 * Sin filtros y con dos o más áreas, las filas se agrupan por área (la etiqueta del grupo se queda
 * fija a la izquierda en escritorio); con filtros o búsqueda, la lista es plana y de la más reciente
 * a la más vieja.
 */
export function RoleManifest({
  slug,
  jobs,
  initial,
  staleQuery = false,
  totalJobs,
  orgName = '',
  profileHref = '/candidate/sign-in',
  website = null,
  updatedLabel = null,
}: RoleManifestProps) {
  const t = useTranslations('careers.manifest');
  const ti = useTranslations('careers.index');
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
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Cascada de entrada solo en la primera pintura: filtrar no debe hacer parpadear resultados.
  const [entering, setEntering] = useState(true);
  const queryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const searchId = `${uid}-q`;

  useEffect(() => {
    const timer = setTimeout(() => {
      setEntering(false);
    }, STAGGER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  // La búsqueda mira los mismos textos que muestra la ficha, en el idioma de la página.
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
  const fresh = useMemo(() => newRoleIds(jobs), [jobs]);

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

  // La barra (layout) recuerda esta URL: la flecha de la ficha vuelve a la lista con sus filtros.
  const rememberListUrl = useRememberListUrl();
  useEffect(() => {
    rememberListUrl(urlKey ? `${pathname}?${urlKey}` : pathname);
  }, [rememberListUrl, urlKey, pathname]);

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

  const applyFacets = useCallback(
    (next: ManifestFilters) => {
      clearTimeout(queryTimer.current);
      startTransition(() => {
        setFilters(next);
      });
      writeUrl(next, 'push');
    },
    [writeUrl],
  );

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
    for (const job of byNewest(visible)) {
      map.set(job.category, [...(map.get(job.category) ?? []), job]);
    }
    return CATEGORY_ORDER.flatMap((category) => {
      const items = map.get(category);
      return items ? [[category, items] as const] : [];
    });
  }, [visible]);
  const flat = useMemo(() => byNewest(visible), [visible]);
  const grouped = !filtering && groups.length > 1;
  const showDate = updatedLabel === null;

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-t border-border pt-4">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
        <Folio className="self-center">01</Folio>
        <h2 id="vacantes-title" className="font-condensed text-section font-semibold">
          {ti('title')}
        </h2>
        <p aria-live="polite" className="font-mono text-sm tabular-nums text-text-2">
          <span aria-hidden>
            {filtering ? `${pad(visible.length)} / ${pad(jobs.length)}` : pad(jobs.length)}
          </span>
          <span className="sr-only">
            {filtering
              ? ti('count', { shown: visible.length, total: jobs.length })
              : ti('countAll', { total: jobs.length })}
          </span>
        </p>
      </div>
      {updatedLabel !== null && jobs.length > 0 ? (
        <p className="font-mono text-xs text-text-2 max-sm:hidden">{updatedLabel}</p>
      ) : null}
    </div>
  );

  if (jobs.length === 0) {
    return (
      <div className="space-y-8">
        {header}
        <div className="max-w-3xl space-y-4 py-4">
          <p className="text-balance font-condensed text-section font-semibold">
            {ti('emptyTitle', { org: orgName })}
          </p>
          <p className="max-w-[52ch] text-lg text-text-2">{ti('emptyBody')}</p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              href={profileHref}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'lg' }),
                'border-candidate/60 text-candidate hover:border-candidate hover:bg-candidate/10 hover:text-candidate',
              )}
            >
              <Icon name="userCheck" />
              {ti('emptyCta')}
            </Link>
            {website !== null ? (
              <a
                href={website.href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={buttonVariants({ variant: 'ghost', size: 'lg' })}
              >
                {ti('visit', { host: website.host })}
                <Icon name="external" />
                <span className="sr-only"> {t('newTab')}</span>
              </a>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const categoryCounts = facetCounts(jobs, filters, 'categories', searchLabels);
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
      const counts =
        facet.key === 'categories'
          ? categoryCounts
          : facetCounts(jobs, filters, facet.key, searchLabels);
      return {
        ...facet,
        options: facet.options.map((option) => ({
          ...option,
          count: counts.get(option.value) ?? 0,
        })),
      };
    });
  const areaFacet = facetDefs.find((facet) => facet.key === 'categories');
  const menuFacets = facetDefs.filter((facet) => facet.key !== 'categories');

  // Pestañas de área (xl): todas si caben; si no, las de más vacantes y el resto en "Más áreas".
  const areaOptions = areaFacet?.options ?? [];
  const byCount = [...areaOptions].sort(
    (a, b) => (categoryCounts.get(b.value) ?? 0) - (categoryCounts.get(a.value) ?? 0),
  );
  const tabValues = new Set(
    (areaOptions.length > AREA_TABS_MAX ? byCount.slice(0, AREA_TABS_WITH_MORE) : byCount).map(
      (option) => option.value,
    ),
  );
  const tabs = areaOptions.filter((option) => tabValues.has(option.value));
  const overflow = areaOptions.filter((option) => !tabValues.has(option.value));

  const tokens = facetDefs.flatMap((facet) =>
    facet.options
      .filter((option) => facet.selected.includes(option.value))
      .map((option) => ({ facet, option })),
  );
  const activeCount = activeFilterCount(filters);
  const capped = totalJobs !== undefined && totalJobs > jobs.length;

  const rowFor = (job: PublicJobSummary, headingLevel: 3 | 4) => (
    <ViewTransition key={job.id}>
      {/* data-reveal: las filas de más abajo aparecen al llegar (ScrollReveal). */}
      <li data-reveal="card" className="min-w-0">
        <JobRow
          slug={slug}
          job={job}
          headingLevel={headingLevel}
          showDate={showDate}
          isNew={fresh.has(job.id)}
        />
      </li>
    </ViewTransition>
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      {header}
      <RolePalette
        slug={slug}
        jobs={jobs}
        searchId={searchId}
        open={paletteOpen}
        setOpen={setPaletteOpen}
        remote={
          facets.workplaces.includes('REMOTE')
            ? () => {
                applyFacets({ ...filters, workplaces: ['REMOTE'] });
              }
            : null
        }
      />

      <div>
        <StickyRail>
          <search
            aria-label={t('toolbarLabel')}
            className="flex items-stretch border-b border-border max-md:border max-md:border-control max-md:bg-panel md:h-(--hm-careers-rail-h)"
          >
            <SearchInput
              id={searchId}
              label={t('searchLabel')}
              placeholder={t('searchPlaceholder')}
              clearLabel={t('clearSearch')}
              shortcut="/"
              variant="underline"
              value={filters.q}
              onValueChange={applyQuery}
              hint={
                <button
                  type="button"
                  onClick={() => {
                    setPaletteOpen(true);
                  }}
                  className="hidden h-7 items-center lg:inline-flex"
                >
                  <Kbd aria-hidden>⌘K</Kbd>
                  <span className="sr-only">{ti('paletteKey')}</span>
                </button>
              }
              className="min-w-0 flex-1 max-md:border-b-0 md:-mb-px md:max-w-[22rem] lg:max-w-[18rem] lg:flex-none lg:basis-[18rem]"
            />
            {areaFacet !== undefined ? (
              <div
                role="group"
                aria-label={t('facetCategory')}
                className="hidden min-w-0 flex-1 items-stretch xl:flex"
              >
                <AreaTab
                  label={ti('all')}
                  count={jobs.length}
                  pressed={filters.categories.length === 0}
                  onClick={() => {
                    clearFacet('categories');
                  }}
                />
                {tabs.map((option) => (
                  <AreaTab
                    key={option.value}
                    label={option.label}
                    count={option.count}
                    pressed={filters.categories.includes(option.value as JobCategory)}
                    onClick={() => {
                      toggle('categories', option.value);
                    }}
                  />
                ))}
                {overflow.length > 0 ? (
                  <FilterMenu
                    label={ti('moreAreas')}
                    options={overflow}
                    selected={filters.categories.filter((value) =>
                      overflow.some((option) => option.value === value),
                    )}
                    onToggle={(value) => {
                      toggle('categories', value);
                    }}
                    onClear={() => {
                      applyFacets({
                        ...filters,
                        categories: filters.categories.filter(
                          (value) => !overflow.some((option) => option.value === value),
                        ),
                      });
                    }}
                    clearLabel={t('clearFacet')}
                    selectedLabel={(count) => t('selectedCount', { count })}
                    variant="tab"
                  />
                ) : null}
              </div>
            ) : (
              <div className="hidden flex-1 xl:block" />
            )}
            {facetDefs.length > 0 ? (
              <>
                <div className="hidden md:ml-auto md:flex">
                  {/* El área va en pestañas desde xl; entre md y xl, en su menú. */}
                  {areaFacet !== undefined ? (
                    <FilterMenu
                      label={areaFacet.label}
                      options={areaFacet.options}
                      selected={areaFacet.selected}
                      onToggle={(value) => {
                        toggle('categories', value);
                      }}
                      onClear={() => {
                        clearFacet('categories');
                      }}
                      clearLabel={t('clearFacet')}
                      selectedLabel={(count) => t('selectedCount', { count })}
                      className="border-l border-border xl:hidden"
                    />
                  ) : null}
                  {menuFacets.map((facet) => (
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
                        className="inline-flex h-5 min-w-5 items-center justify-center bg-brand px-1 font-mono text-[0.6875rem] font-medium tabular-nums text-on-brand"
                      >
                        {activeCount}
                      </span>
                      <span className="sr-only">
                        {' '}
                        ({t('selectedCount', { count: activeCount })})
                      </span>
                    </>
                  ) : null}
                </button>
              </>
            ) : null}
          </search>
        </StickyRail>

        {tokens.length > 0 || filtering || capped ? (
          <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 pt-3">
            {capped ? (
              <p className="label-mono text-text-2">
                {t('capped', { shown: jobs.length, total: totalJobs })}
              </p>
            ) : null}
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
                className="text-sm text-text-2 underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-brand-mark"
              >
                {t('clearAll')}
              </button>
            ) : null}
          </div>
        ) : null}

        <HudFrame variant="crosshair" className="mt-4 sm:mt-6 lg-short:mt-4">
          {visible.length === 0 ? (
            <div className="space-y-3 border-y border-border px-3 py-10 sm:px-4">
              <p className="text-balance font-condensed text-2xl font-medium">
                {filters.q.trim() !== ''
                  ? ti('noMatch', { query: filters.q.trim() })
                  : ti('noMatchFilters')}
              </p>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                <button
                  type="button"
                  onClick={clearAll}
                  className="text-foreground underline decoration-brand-mark underline-offset-4"
                >
                  {t('clearFilters')}
                </button>
                <Link
                  href={profileHref}
                  className="text-candidate underline decoration-candidate/50 underline-offset-4 hover:decoration-candidate"
                >
                  {ti('talent')}
                </Link>
              </div>
            </div>
          ) : grouped ? (
            <div className="border-t border-border">
              {groups.map(([category, items]) => (
                <section
                  key={category}
                  aria-labelledby={`${uid}-g-${category}`}
                  className="border-b border-border last:border-b-0 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]"
                >
                  <div className="px-3 pb-1 pt-5 sm:px-4 lg:border-r lg:border-border lg:py-5">
                    <h3
                      id={`${uid}-g-${category}`}
                      className="flex items-baseline gap-2 font-condensed text-sm font-medium uppercase tracking-[0.08em] text-text-2 lg:sticky lg:top-[calc(var(--hm-careers-nav-h)+var(--hm-careers-rail-h)+1rem)] lg:z-20"
                    >
                      {tc(category)}
                      <span className="font-mono text-xs tabular-nums">
                        <span aria-hidden>{pad(items.length)}</span>
                        <span className="sr-only">{t('groupCount', { count: items.length })}</span>
                      </span>
                    </h3>
                  </div>
                  <ul
                    className={cn('[&>li:last-child_article]:border-b-0', entering && 'hm-rows-in')}
                  >
                    {items.map((job) => rowFor(job, 4))}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <ul
              className={cn(
                'border-t border-border [&>li:last-child_article]:border-b-0',
                entering && 'hm-rows-in',
              )}
            >
              {flat.map((job) => rowFor(job, 3))}
            </ul>
          )}
        </HudFrame>
      </div>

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
              <legend className="label-mono mb-2.5 text-text-2">{facet.label}</legend>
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
                          ? 'border-brand-mark bg-brand-wash text-foreground'
                          : option.count === 0
                            ? 'border-border text-text-3 hover:border-control'
                            : 'border-border text-text-2 hover:border-control hover:text-foreground',
                      )}
                    >
                      {pressed ? <Icon name="check" size={14} className="text-brand-text" /> : null}
                      {option.label}
                      <span className="font-mono text-xs tabular-nums text-text-2">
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
          <button
            type="button"
            onClick={clearAll}
            disabled={!filtering}
            className={buttonVariants({ variant: 'ghost' })}
          >
            {t('clearAll')}
          </button>
          <button
            type="button"
            onClick={() => {
              setSheetOpen(false);
            }}
            className={buttonVariants({ variant: 'brand' })}
          >
            {t('showResults', { count: visible.length })}
          </button>
        </div>
      </Modal>
    </div>
  );
}

/** Pestaña de área del riel: texto con su conteo; la activa lleva el subrayado de la marca. */
function AreaTab({
  label,
  count,
  pressed,
  onClick,
}: {
  readonly label: string;
  readonly count: number;
  readonly pressed: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'relative inline-flex shrink-0 items-center gap-2 px-3 text-sm transition-colors duration-150',
        'after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-brand-mark after:transition-transform after:duration-150 after:ease-hm-out',
        pressed
          ? 'text-foreground after:scale-x-100'
          : count === 0
            ? 'text-text-3 after:scale-x-0 hover:text-text-2'
            : 'text-text-2 after:scale-x-0 hover:text-foreground',
      )}
    >
      {label}
      <span className="font-mono text-[0.6875rem] tabular-nums text-text-2">{count}</span>
    </button>
  );
}

/**
 * Riel de filtros: en escritorio (y con alto suficiente) se queda pegado bajo el masthead mientras
 * dura la lista; al quedar pegado gana una línea de sombra (data-stuck, con un centinela y un
 * IntersectionObserver; nada de escuchar el scroll). En móvil no se pega: el masthead ya ofrece
 * volver a las vacantes.
 */
function StickyRail({ children }: { readonly children: ReactNode }) {
  const sentinelRef = useRef<HTMLSpanElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const rail = railRef.current;
    if (sentinel === null || rail === null || typeof IntersectionObserver === 'undefined') return;
    // Alto real del masthead (56 px por token); sin masthead (pruebas), el borde de la ventana.
    const navHeight = Math.round(
      document.querySelector('[data-careers-masthead]')?.getBoundingClientRect().height ?? 0,
    );
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry === undefined) return;
        rail.toggleAttribute(
          'data-stuck',
          !entry.isIntersecting && entry.boundingClientRect.top < navHeight,
        );
      },
      { rootMargin: `-${String(navHeight + 1)}px 0px 0px 0px` },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <>
      <span ref={sentinelRef} aria-hidden className="block h-px" />
      <div
        ref={railRef}
        data-careers-rail
        className="z-30 bg-background md:[@media(min-height:43.75rem)]:sticky md:[@media(min-height:43.75rem)]:top-(--hm-careers-nav-h)"
      >
        {children}
      </div>
    </>
  );
}
