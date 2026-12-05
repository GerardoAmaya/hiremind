// Solo tuplas simples y tipos: este módulo va al navegador y no debe cargar zod.
import {
  JOB_CATEGORY_VALUES,
  JOB_LEVEL_VALUES,
  WORKPLACE_TYPE_VALUES,
  type JobCategory,
  type JobLevel,
  type PublicJobSummary,
  type WorkplaceType,
} from '@hiremind/shared';

/**
 * Filtros de la página pública de empleos. Selección múltiple por faceta y una búsqueda de texto,
 * todo en la URL para que un link filtrado se pueda compartir:
 *   ?q=react&category=ENGINEERING,QA&level=MID&workplace=REMOTE,HYBRID
 * Los links viejos con un solo valor (?category=QA) siguen funcionando.
 */
export interface ManifestFilters {
  /** Búsqueda libre (título, stack, ubicación, modalidad o área). '' = sin búsqueda. */
  readonly q: string;
  readonly categories: readonly JobCategory[];
  readonly levels: readonly JobLevel[];
  /** Modalidad (?workplace=REMOTE,HYBRID,ONSITE). */
  readonly workplaces: readonly WorkplaceType[];
}

export type FacetKey = 'categories' | 'levels' | 'workplaces';

export const EMPTY_FILTERS: ManifestFilters = { q: '', categories: [], levels: [], workplaces: [] };

/** Tope de la búsqueda (caracteres). Más largo no tiene sentido para títulos de vacantes. */
export const SEARCH_MAX = 80;

/** Orden fijo de cada faceta (también ordena la query: misma URL para la misma selección). */
export const CATEGORY_ORDER: readonly JobCategory[] = JOB_CATEGORY_VALUES;
export const LEVEL_ORDER: readonly JobLevel[] = JOB_LEVEL_VALUES;
export const WORKPLACE_ORDER: readonly WorkplaceType[] = WORKPLACE_TYPE_VALUES;

/** Código corto de cada categoría (CategoryMark). */
export const CATEGORY_CODE: Record<JobCategory, string> = {
  ENGINEERING: 'ENG',
  QA: 'QA',
  PRODUCT: 'PRD',
  AUDIT: 'AUD',
  ACCOUNTING: 'ACC',
  HR: 'HR',
};

/** Paso de LevelTicks por nivel. */
export const LEVEL_STEP: Record<JobLevel, number> = { JUNIOR: 1, MID: 2, SENIOR: 3 };

/** Ícono de cada modalidad (MetaChip). */
export const WORKPLACE_ICON = { REMOTE: 'laptop', HYBRID: 'building', ONSITE: 'building' } as const;

type QueryInput = URLSearchParams | Record<string, string | string[] | undefined>;

function valuesOf(params: QueryInput, key: string): string[] {
  const raw =
    params instanceof URLSearchParams
      ? params.getAll(key)
      : [params[key] ?? []].flat().filter((value): value is string => typeof value === 'string');
  // Separados por comas o repetidos; como mucho unos pocos valores (lista blanca después).
  return raw
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .slice(0, 12);
}

/** Valores válidos de una faceta, sin repetir y en el orden fijo (lista blanca). */
function pick<T extends string>(values: string[], order: readonly T[]): T[] {
  const set = new Set(values);
  return order.filter((value) => set.has(value));
}

// Sin caracteres de control (la búsqueda solo se compara en el navegador, pero va en la URL).
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/** Limpia la búsqueda: sin controles, espacios colapsados y con tope. */
export function cleanQuery(value: string): string {
  return value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trimStart().slice(0, SEARCH_MAX);
}

/** Filtros desde la query (lista blanca: cualquier otro valor se ignora). */
export function parseManifestFilters(params: QueryInput): ManifestFilters {
  const q = params instanceof URLSearchParams ? params.get('q') : [params.q ?? []].flat()[0];
  return {
    q: cleanQuery(typeof q === 'string' ? q : '').trim(),
    categories: pick(valuesOf(params, 'category'), CATEGORY_ORDER),
    levels: pick(valuesOf(params, 'level'), LEVEL_ORDER),
    workplaces: pick(valuesOf(params, 'workplace'), WORKPLACE_ORDER),
  };
}

type FacetJob = Pick<PublicJobSummary, 'category' | 'level' | 'workplaceType'>;

/** Valores de cada faceta que existen en la lista (solo esas opciones se muestran). */
export function availableFacets(jobs: readonly FacetJob[]): {
  categories: JobCategory[];
  levels: JobLevel[];
  workplaces: WorkplaceType[];
} {
  return {
    categories: CATEGORY_ORDER.filter((value) => jobs.some((job) => job.category === value)),
    levels: LEVEL_ORDER.filter((value) => jobs.some((job) => job.level === value)),
    workplaces: WORKPLACE_ORDER.filter((value) => jobs.some((job) => job.workplaceType === value)),
  };
}

/**
 * Quita de los filtros de la URL lo que no existe en la lista: un área, nivel o modalidad que
 * ninguna vacante tiene (p. ej. un link compartido con ?workplace=HYBRID cuando la empresa solo
 * tiene remotas) dejaría la lista vacía con un filtro que no se puede quitar desde un menú.
 * `stale` indica que la URL traía algo de eso y hay que limpiarla.
 */
export function reconcileManifestFilters(
  filters: ManifestFilters,
  jobs: readonly FacetJob[],
): { filters: ManifestFilters; stale: boolean } {
  const facets = availableFacets(jobs);
  const next: ManifestFilters = {
    q: filters.q,
    categories: filters.categories.filter((value) => facets.categories.includes(value)),
    levels: filters.levels.filter((value) => facets.levels.includes(value)),
    workplaces: filters.workplaces.filter((value) => facets.workplaces.includes(value)),
  };
  const stale =
    next.categories.length !== filters.categories.length ||
    next.levels.length !== filters.levels.length ||
    next.workplaces.length !== filters.workplaces.length;
  return { filters: next, stale };
}

/** Query de los filtros (solo los activos, en orden estable). */
export function manifestQuery(filters: ManifestFilters): string {
  const params = new URLSearchParams();
  const q = filters.q.trim();
  if (q) params.set('q', q);
  if (filters.categories.length > 0) params.set('category', filters.categories.join(','));
  if (filters.levels.length > 0) params.set('level', filters.levels.join(','));
  if (filters.workplaces.length > 0) params.set('workplace', filters.workplaces.join(','));
  // Las comas quedan legibles en la URL (son válidas en la query).
  return params.toString().replace(/%2C/g, ',');
}

export function activeFilterCount(filters: ManifestFilters): number {
  return filters.categories.length + filters.levels.length + filters.workplaces.length;
}

export function isFiltering(filters: ManifestFilters): boolean {
  return filters.q.trim() !== '' || activeFilterCount(filters) > 0;
}

/** Texto sin acentos ni mayúsculas para comparar ("Ingeniería" encuentra "ingenieria"). */
export function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export type SearchJob = FacetJob & Pick<PublicJobSummary, 'title' | 'stack' | 'location'>;

/**
 * Textos visibles de una vacante que entran a la búsqueda además del título y el stack, ya en el
 * idioma de la página: el área, la ubicación como la muestra la tarjeta (ciudad y país) y la
 * modalidad ("Remoto"). Se buscan los mismos textos que se ven.
 */
export interface SearchLabels {
  readonly category: (category: JobCategory) => string;
  readonly location?: ((job: SearchJob) => string) | undefined;
  readonly workplace?: ((workplace: WorkplaceType) => string) | undefined;
}

/** Etiquetas de búsqueda: una función de área (compatibilidad) o el juego completo. */
export type SearchLabelInput = SearchLabels | ((category: JobCategory) => string);

const NO_LABELS: SearchLabels = { category: () => '' };

function labelsOf(input: SearchLabelInput | undefined): SearchLabels {
  if (input === undefined) return NO_LABELS;
  return typeof input === 'function' ? { category: input } : input;
}

/**
 * ¿La vacante coincide con la búsqueda? Todas las palabras deben aparecer en el título, el stack,
 * la ciudad, o en los textos visibles de `labels` (área, ubicación con país y modalidad). Sin
 * acentos ni mayúsculas: "mexico" encuentra "México".
 */
export function matchesQuery(
  job: SearchJob,
  q: string,
  labels?: SearchLabelInput | string,
): boolean {
  const terms = normalizeText(q).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const set = typeof labels === 'string' ? { category: () => labels } : labelsOf(labels);
  const haystack = normalizeText(
    [
      job.title,
      ...job.stack,
      job.location?.city ?? '',
      set.category(job.category),
      set.location?.(job) ?? '',
      job.workplaceType !== null ? (set.workplace?.(job.workplaceType) ?? '') : '',
    ].join(' '),
  );
  return terms.every((term) => haystack.includes(term));
}

function matchesFacets(job: FacetJob, filters: ManifestFilters, skip?: FacetKey): boolean {
  return (
    (skip === 'categories' ||
      filters.categories.length === 0 ||
      filters.categories.includes(job.category)) &&
    (skip === 'levels' || filters.levels.length === 0 || filters.levels.includes(job.level)) &&
    (skip === 'workplaces' ||
      filters.workplaces.length === 0 ||
      (job.workplaceType !== null && filters.workplaces.includes(job.workplaceType)))
  );
}

/** Vacantes que pasan la búsqueda y todas las facetas. */
export function filterJobs<T extends SearchJob>(
  jobs: readonly T[],
  filters: ManifestFilters,
  labels?: SearchLabelInput,
): T[] {
  const set = labelsOf(labels);
  return jobs.filter((job) => matchesFacets(job, filters) && matchesQuery(job, filters.q, set));
}

/**
 * Conteo por opción de una faceta con los DEMÁS filtros aplicados (facetas cruzadas): cada opción
 * dice cuántas vacantes habría si se marcara.
 */
export function facetCounts<T extends SearchJob>(
  jobs: readonly T[],
  filters: ManifestFilters,
  facet: FacetKey,
  labels?: SearchLabelInput,
): Map<string, number> {
  const set = labelsOf(labels);
  const counts = new Map<string, number>();
  for (const job of jobs) {
    if (!matchesFacets(job, filters, facet)) continue;
    if (!matchesQuery(job, filters.q, set)) continue;
    const value =
      facet === 'categories' ? job.category : facet === 'levels' ? job.level : job.workplaceType;
    if (value === null) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

/** Más recientes primero (la lista plana cuando hay filtros). */
export function byNewest<T extends Pick<PublicJobSummary, 'postedAt'>>(jobs: readonly T[]): T[] {
  return [...jobs].sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt));
}

/** Alterna un valor en una selección y la devuelve en el orden fijo de su faceta. */
export function toggleValue<T extends string>(
  selected: readonly T[],
  value: T,
  order: readonly T[],
): T[] {
  const set = new Set(selected);
  if (set.has(value)) set.delete(value);
  else set.add(value);
  return order.filter((item) => set.has(item));
}
