import type {
  BenefitSummary,
  EvaluationMode,
  JobCategory,
  Locale,
  PublicCareersPage,
  PublicJobSummary,
  WorkplaceType,
} from '@hiremind/shared';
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
  /** Vacantes con el salario publicado (la empresa lo marcó; si no, la API no lo manda). */
  readonly salaried: number;
  /**
   * Vacantes por modo del proceso. `unknown` cuenta las que no lo dicen (una API anterior durante
   * un despliegue): entonces la página muestra el recorrido común.
   */
  readonly modes: Readonly<Record<EvaluationMode | 'unknown', number>>;
}

const LANGUAGE_ORDER: readonly Locale[] = ['es', 'en'];

type StatsJob = Pick<
  PublicJobSummary,
  'category' | 'language' | 'location' | 'postedAt' | 'workplaceType' | 'process' | 'salary'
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
  let salaried = 0;
  const modes = { CHALLENGE: 0, TECHNICAL_INTERVIEW: 0, unknown: 0 };
  for (const job of jobs) {
    if (job.salary !== null) salaried += 1;
    modes[job.process ?? 'unknown'] += 1;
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
    salaried,
    modes,
  };
}

/**
 * Qué recorrido muestra "Cómo contratamos": el de un solo modo si todas las vacantes lo comparten,
 * los dos (con selector) si hay de ambos, o el recorrido común si no hay vacantes o alguna no dice
 * su modo (sin inventar). `initial` es el modo con más vacantes (empate: reto).
 */
export type ProcessView =
  | { readonly kind: 'common' }
  | { readonly kind: 'single'; readonly mode: EvaluationMode }
  | { readonly kind: 'mixed'; readonly initial: EvaluationMode };

export function processView(modes: CareersStats['modes']): ProcessView {
  const { CHALLENGE: challenge, TECHNICAL_INTERVIEW: technical, unknown } = modes;
  if (unknown > 0 || challenge + technical === 0) return { kind: 'common' };
  if (technical === 0) return { kind: 'single', mode: 'CHALLENGE' };
  if (challenge === 0) return { kind: 'single', mode: 'TECHNICAL_INTERVIEW' };
  return { kind: 'mixed', initial: technical > challenge ? 'TECHNICAL_INTERVIEW' : 'CHALLENGE' };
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

/**
 * La sección de beneficios existe (y el masthead la enlaza) si la empresa declaró beneficios de toda
 * la empresa (fase B) o si la API resumió alguno de sus vacantes.
 */
export function hasBenefitsSection(
  page: Pick<PublicCareersPage, 'benefitsSummary' | 'jobs'> & {
    readonly organization?: Pick<PublicCareersPage['organization'], 'perks'>;
  },
): boolean {
  if ((page.organization?.perks.length ?? 0) > 0) return true;
  return page.benefitsSummary.length > 0 && page.jobs.length > 0;
}

/** Un beneficio de la sección: de toda la empresa (fase B) o resumido de las vacantes. */
export type BenefitItem =
  | { readonly kind: 'company'; readonly label: string }
  | { readonly kind: 'roles'; readonly label: string; readonly count: number };

const benefitKey = (label: string) => label.replace(/\s+/g, ' ').trim().toLocaleLowerCase();

/**
 * Beneficios en orden: primero los de toda la empresa (como los escribió), luego los de las
 * vacantes que no repiten uno de la empresa (sin distinguir mayúsculas ni espacios).
 */
export function mergeBenefits(
  perks: readonly string[],
  summary: readonly BenefitSummary[],
): BenefitItem[] {
  const seen = new Set(perks.map(benefitKey));
  return [
    ...perks.map((label) => ({ kind: 'company' as const, label })),
    ...summary
      .filter((benefit) => !seen.has(benefitKey(benefit.label)))
      .map((benefit) => ({ kind: 'roles' as const, label: benefit.label, count: benefit.count })),
  ];
}

/** Beneficios de una vacante sin los que ya dice la empresa para todos (la ficha los lista arriba). */
export function roleOnlyBenefits(perks: readonly string[], benefits: readonly string[]): string[] {
  const seen = new Set(perks.map(benefitKey));
  return benefits.filter((benefit) => !seen.has(benefitKey(benefit)));
}
