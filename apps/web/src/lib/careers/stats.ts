import type { JobCategory, Locale, PublicJobSummary, WorkplaceType } from '@hiremind/shared';
import { CATEGORY_ORDER, WORKPLACE_ORDER } from './filters';
import { formatShortLocation } from './posting';

/** Lo que la página de empleos deriva de las vacantes publicadas (sin inventar cifras). */
export interface CareersStats {
  readonly total: number;
  /** Áreas distintas, en el orden canónico del sistema. */
  readonly categories: readonly JobCategory[];
  /** Ciudades o países distintos ("Ciudad|PA" o "|PA"); las vacantes sin ubicación no cuentan. */
  readonly locations: number;
  /** Vacantes remotas o híbridas; null si ninguna vacante dice su modalidad (no hay dato). */
  readonly flexible: number | null;
  /** Idiomas de entrevista distintos, en orden estable (es antes que en). */
  readonly languages: readonly Locale[];
  /** Fecha (ISO) de la vacante más reciente; null sin vacantes. */
  readonly newestPostedAt: string | null;
  /** Todas se publicaron el mismo día (UTC): entonces la fecha va una vez en el encabezado. */
  readonly sameDay: boolean;
}

const LANGUAGE_ORDER: readonly Locale[] = ['es', 'en'];

type StatsJob = Pick<
  PublicJobSummary,
  'category' | 'language' | 'location' | 'postedAt' | 'workplaceType'
>;

/**
 * Clave única de una ubicación: ciudad recortada y en minúsculas más el país ("san salvador|SV" o
 * "|SV"). La usan la tira de cifras y "Dónde contratamos", así las dos cuentan lo mismo.
 */
export function locationKey(location: NonNullable<PublicJobSummary['location']>): string {
  return `${(location.city ?? '').trim().toLowerCase()}|${location.country}`;
}

/** Cifras de la tira de datos y del índice. Pura: se prueba con listas de 0, 1 y N vacantes. */
export function deriveCareersStats(jobs: readonly StatsJob[]): CareersStats {
  const categories = new Set<JobCategory>();
  const locations = new Set<string>();
  const languages = new Set<Locale>();
  const days = new Set<string>();
  let flexible = 0;
  let withMode = 0;
  let newest: string | null = null;
  for (const job of jobs) {
    categories.add(job.category);
    languages.add(job.language);
    if (job.location !== null) {
      locations.add(locationKey(job.location));
    }
    if (job.workplaceType !== null) {
      withMode += 1;
      if (job.workplaceType === 'REMOTE' || job.workplaceType === 'HYBRID') flexible += 1;
    }
    days.add(job.postedAt.slice(0, 10));
    if (newest === null || job.postedAt > newest) newest = job.postedAt;
  }
  return {
    total: jobs.length,
    categories: CATEGORY_ORDER.filter((category) => categories.has(category)),
    locations: locations.size,
    flexible: withMode === 0 ? null : flexible,
    languages: LANGUAGE_ORDER.filter((language) => languages.has(language)),
    newestPostedAt: newest,
    sameDay: jobs.length > 1 && days.size === 1,
  };
}

/** Días que una vacante se considera "nueva". */
export const NEW_ROLE_DAYS = 7;

/**
 * La etiqueta "Nuevo" solo informa si distingue: se marca la vacante de menos de 7 días cuando NO
 * todas lo son (en una página recién creada, todas serían "nuevas" y la etiqueta no diría nada).
 */
export function newRoleIds(
  jobs: readonly Pick<PublicJobSummary, 'id' | 'postedAt'>[],
  now: number = Date.now(),
): ReadonlySet<string> {
  const limit = now - NEW_ROLE_DAYS * 24 * 60 * 60 * 1000;
  const fresh = jobs.filter((job) => Date.parse(job.postedAt) >= limit);
  if (fresh.length === jobs.length) return new Set();
  return new Set(fresh.map((job) => job.id));
}

/**
 * Dónde contrata la empresa: cada ubicación distinta ("San Salvador, SV" o el país) con cuántas
 * vacantes tiene, de más a menos (empates en orden alfabético). Sin ubicación no cuenta. Agrupa con
 * locationKey (igual que la tira de cifras) y muestra la ciudad como se escribió la primera vez.
 */
export function hiringPlaces(
  jobs: readonly Pick<PublicJobSummary, 'location'>[],
  locale: string,
): { readonly label: string; readonly count: number }[] {
  const places = new Map<string, { label: string; count: number }>();
  for (const job of jobs) {
    if (job.location === null) continue;
    const key = locationKey(job.location);
    const found = places.get(key);
    if (found !== undefined) {
      found.count += 1;
      continue;
    }
    const city = (job.location.city ?? '').trim();
    const label = formatShortLocation({ ...job.location, city: city === '' ? null : city }, locale);
    if (label !== null) places.set(key, { label, count: 1 });
  }
  return [...places.values()]
    .map(({ label, count }) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, locale));
}

/** Vacantes por modalidad (solo las que la dicen), en el orden canónico; vacío sin datos. */
export function workplaceSplit(
  jobs: readonly Pick<PublicJobSummary, 'workplaceType'>[],
): { readonly mode: WorkplaceType; readonly count: number }[] {
  const counts = new Map<WorkplaceType, number>();
  for (const job of jobs) {
    if (job.workplaceType !== null) {
      counts.set(job.workplaceType, (counts.get(job.workplaceType) ?? 0) + 1);
    }
  }
  return WORKPLACE_ORDER.filter((mode) => counts.has(mode)).map((mode) => ({
    mode,
    count: counts.get(mode) ?? 0,
  }));
}
