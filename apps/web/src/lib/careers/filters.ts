import {
  jobCategorySchema,
  jobLevelSchema,
  workplaceTypeSchema,
  type JobCategory,
  type JobLevel,
  type WorkplaceType,
} from '@hiremind/shared';

export interface ManifestFilters {
  category: JobCategory | null;
  level: JobLevel | null;
  /** Modalidad (?workplace=REMOTE|HYBRID|ONSITE). */
  workplace: WorkplaceType | null;
}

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

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Filtros desde la query (lista blanca: cualquier otro valor se ignora). */
export function parseManifestFilters(
  params: Record<string, string | string[] | undefined>,
): ManifestFilters {
  const category = jobCategorySchema.safeParse(first(params.category));
  const level = jobLevelSchema.safeParse(first(params.level));
  const workplace = workplaceTypeSchema.safeParse(first(params.workplace));
  return {
    category: category.success ? category.data : null,
    level: level.success ? level.data : null,
    workplace: workplace.success ? workplace.data : null,
  };
}

/**
 * Quita de los filtros de la URL lo que no existe en la lista: una categoría o modalidad que
 * ninguna vacante tiene (p. ej. un link compartido con ?workplace=HYBRID cuando la empresa solo
 * tiene remotas) dejaría la lista vacía y un control sin opción marcada, o un filtro activo que
 * no se ve. `stale` indica que la URL traía algo de eso y hay que limpiarla.
 */
export function reconcileManifestFilters(
  filters: ManifestFilters,
  jobs: readonly { category: JobCategory; workplaceType: WorkplaceType | null }[],
): { filters: ManifestFilters; stale: boolean } {
  const category =
    filters.category !== null && jobs.some((job) => job.category === filters.category)
      ? filters.category
      : null;
  const workplace =
    filters.workplace !== null && jobs.some((job) => job.workplaceType === filters.workplace)
      ? filters.workplace
      : null;
  return {
    filters: { category, level: filters.level, workplace },
    stale: category !== filters.category || workplace !== filters.workplace,
  };
}

/** Query de los filtros (solo los activos, en orden estable). */
export function manifestQuery(filters: ManifestFilters): string {
  const params = new URLSearchParams();
  if (filters.category) params.set('category', filters.category);
  if (filters.level) params.set('level', filters.level);
  if (filters.workplace) params.set('workplace', filters.workplace);
  return params.toString();
}

/** Ícono de cada modalidad (MetaChip). */
export const WORKPLACE_ICON = { REMOTE: 'laptop', HYBRID: 'building', ONSITE: 'building' } as const;
