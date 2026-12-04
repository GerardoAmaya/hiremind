import {
  jobCategorySchema,
  jobLevelSchema,
  type JobCategory,
  type JobLevel,
} from '@hiremind/shared';

export interface ManifestFilters {
  category: JobCategory | null;
  level: JobLevel | null;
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
  return {
    category: category.success ? category.data : null,
    level: level.success ? level.data : null,
  };
}
