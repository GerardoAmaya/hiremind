import {
  countryCodeSchema,
  currencyCodeSchema,
  type CountryCode,
  type CurrencyCode,
  type EmploymentType,
  type JobLocation,
  type SalaryPeriod,
  type WorkplaceType,
  type JobPatch,
  type SalaryRange,
} from '@hiremind/shared';
import type { Job as JobRow } from '../generated/prisma/client.js';

/**
 * Datos de publicación de una vacante (careers polish): traducción entre el contrato (location y
 * salary como objetos) y las columnas planas de la tabla Job.
 */

type PostingRow = Pick<
  JobRow,
  | 'workplaceType'
  | 'employmentType'
  | 'locationCountry'
  | 'locationCity'
  | 'salaryMin'
  | 'salaryMax'
  | 'salaryCurrency'
  | 'salaryPeriod'
  | 'showSalary'
  | 'responsibilities'
  | 'requirements'
  | 'benefits'
>;

const isCountry = (value: string): value is CountryCode =>
  countryCodeSchema.safeParse(value).success;
const isCurrency = (value: string): value is CurrencyCode =>
  currencyCodeSchema.safeParse(value).success;

export function locationOf(
  row: Pick<PostingRow, 'locationCountry' | 'locationCity'>,
): JobLocation | null {
  if (row.locationCountry === null || !isCountry(row.locationCountry)) return null;
  return { country: row.locationCountry, city: row.locationCity };
}

export function salaryOf(
  row: Pick<PostingRow, 'salaryMin' | 'salaryMax' | 'salaryCurrency' | 'salaryPeriod'>,
): SalaryRange | null {
  const { salaryMin: min, salaryMax: max, salaryCurrency: currency, salaryPeriod: period } = row;
  if (min === null || max === null || currency === null || period === null) return null;
  if (!isCurrency(currency)) return null;
  return { min, max, currency, period };
}

/**
 * Salario que puede salir en una respuesta PÚBLICA (lista, detalle e insertable de careers): solo si
 * la vacante marcó "mostrar salario" y el rango está completo; si no, null. Es la única regla: la
 * lista y el detalle la usan las dos para que no se desalineen (los tests de fuga la cubren).
 */
export function publicSalaryOf(
  row: Pick<
    PostingRow,
    'showSalary' | 'salaryMin' | 'salaryMax' | 'salaryCurrency' | 'salaryPeriod'
  >,
): SalaryRange | null {
  return row.showSalary ? salaryOf(row) : null;
}

/** Columnas que necesita publicSalaryOf (para los select de Prisma de las rutas públicas). */
export const PUBLIC_SALARY_SELECT = {
  showSalary: true,
  salaryMin: true,
  salaryMax: true,
  salaryCurrency: true,
  salaryPeriod: true,
} as const;

/** Campos de publicación de la respuesta de la empresa (todo, incluido el salario oculto). */
export function postingOf(row: PostingRow) {
  const salary = salaryOf(row);
  return {
    workplaceType: row.workplaceType,
    employmentType: row.employmentType,
    location: locationOf(row),
    salary,
    showSalary: row.showSalary && salary !== null,
    responsibilities: row.responsibilities,
    requirements: row.requirements,
    benefits: row.benefits,
  };
}

type PostingPatch = Pick<
  JobPatch,
  | 'workplaceType'
  | 'employmentType'
  | 'location'
  | 'salary'
  | 'showSalary'
  | 'responsibilities'
  | 'requirements'
  | 'benefits'
>;

/** Columnas planas de publicación (valen tanto para el alta como para el PATCH). */
export interface PostingColumns {
  workplaceType?: WorkplaceType | null;
  employmentType?: EmploymentType | null;
  locationCountry?: string | null;
  locationCity?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: SalaryPeriod | null;
  showSalary?: boolean;
  responsibilities?: string[];
  requirements?: string[];
  benefits?: string[];
}

/**
 * Columnas a escribir para los campos de publicación ENVIADOS (un PATCH solo toca lo enviado).
 * `currentSalary` es el salario guardado: sin salario, "mostrar salario" queda en false.
 */
export function postingData(
  patch: PostingPatch,
  currentSalary: SalaryRange | null = null,
): PostingColumns {
  const data: PostingColumns = {};
  if (patch.workplaceType !== undefined) data.workplaceType = patch.workplaceType;
  if (patch.employmentType !== undefined) data.employmentType = patch.employmentType;
  if (patch.location !== undefined) {
    data.locationCountry = patch.location?.country ?? null;
    data.locationCity = patch.location?.city ?? null;
  }
  if (patch.salary !== undefined) {
    data.salaryMin = patch.salary?.min ?? null;
    data.salaryMax = patch.salary?.max ?? null;
    data.salaryCurrency = patch.salary?.currency ?? null;
    data.salaryPeriod = patch.salary?.period ?? null;
  }
  const salary = patch.salary === undefined ? currentSalary : patch.salary;
  if (patch.showSalary !== undefined) data.showSalary = patch.showSalary && salary !== null;
  else if (salary === null) data.showSalary = false;
  if (patch.responsibilities !== undefined) data.responsibilities = patch.responsibilities;
  if (patch.requirements !== undefined) data.requirements = patch.requirements;
  if (patch.benefits !== undefined) data.benefits = patch.benefits;
  return data;
}

/** Llaves de publicación del contrato (se quitan del PATCH antes de mapear el resto). */
export const POSTING_KEYS = [
  'workplaceType',
  'employmentType',
  'location',
  'salary',
  'showSalary',
  'responsibilities',
  'requirements',
  'benefits',
] as const satisfies readonly (keyof PostingPatch)[];

/** Separa los campos de publicación del resto de un PATCH o alta. */
export function splitPosting<T extends PostingPatch>(
  input: T,
): { posting: PostingPatch; rest: Omit<T, (typeof POSTING_KEYS)[number]> } {
  const posting: PostingPatch = {};
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if ((POSTING_KEYS as readonly string[]).includes(key)) {
      Object.assign(posting, { [key]: value });
    } else {
      rest[key] = value;
    }
  }
  return { posting, rest: rest as Omit<T, (typeof POSTING_KEYS)[number]> };
}
