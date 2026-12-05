import {
  citySchema,
  jobPatchSchema,
  postingItemSchema,
  salaryRangeSchema,
  type CountryCode,
  type CurrencyCode,
  type EmploymentType,
  type Job,
  type JobPatch,
  type JobLocation,
  type SalaryPeriod,
  type SalaryRange,
  type WorkplaceType,
} from '@hiremind/shared';

/** Estado editable de los datos de publicación (todo en crudo; se convierte al validar). */
export interface PostingForm {
  readonly workplaceType: WorkplaceType | null;
  readonly employmentType: EmploymentType | null;
  readonly country: CountryCode | '';
  readonly city: string;
  /** El rango salarial se agrega a propósito: sin él no se envía salario. */
  readonly salaryEnabled: boolean;
  readonly salaryMin: string;
  readonly salaryMax: string;
  readonly currency: CurrencyCode;
  readonly period: SalaryPeriod;
  readonly showSalary: boolean;
  readonly responsibilities: readonly string[];
  readonly requirements: readonly string[];
  readonly benefits: readonly string[];
}

export function emptyPostingForm(): PostingForm {
  return {
    workplaceType: null,
    employmentType: null,
    country: '',
    city: '',
    salaryEnabled: false,
    salaryMin: '',
    salaryMax: '',
    currency: 'USD',
    period: 'MONTH',
    showSalary: false,
    responsibilities: [],
    requirements: [],
    benefits: [],
  };
}

/** Formulario desde una vacante guardada (ficha de la vacante → editar). */
export function postingFormFromJob(job: Job): PostingForm {
  return {
    workplaceType: job.workplaceType,
    employmentType: job.employmentType,
    country: job.location?.country ?? '',
    city: job.location?.city ?? '',
    salaryEnabled: job.salary !== null,
    salaryMin: job.salary === null ? '' : String(job.salary.min),
    salaryMax: job.salary === null ? '' : String(job.salary.max),
    currency: job.salary?.currency ?? 'USD',
    period: job.salary?.period ?? 'MONTH',
    showSalary: job.showSalary,
    responsibilities: job.responsibilities,
    requirements: job.requirements,
    benefits: job.benefits,
  };
}

/** Entero no negativo escrito por la persona ("1,800" o "1 800" también valen); NaN si no. */
export function parseAmount(text: string): number {
  const clean = text.replace(/[\s,._]/g, '');
  return /^\d{1,10}$/.test(clean) ? Number(clean) : Number.NaN;
}

function locationValue(form: PostingForm): JobLocation | null | 'invalid' {
  if (form.country === '') return form.city.trim() === '' ? null : 'invalid';
  const city = form.city.trim();
  if (city === '') return { country: form.country, city: null };
  return citySchema.safeParse(city).success ? { country: form.country, city } : 'invalid';
}

function salaryValue(form: PostingForm): SalaryRange | null | 'invalid' {
  if (!form.salaryEnabled) return null;
  const parsed = salaryRangeSchema.safeParse({
    min: parseAmount(form.salaryMin),
    max: parseAmount(form.salaryMax),
    currency: form.currency,
    period: form.period,
  });
  return parsed.success ? parsed.data : 'invalid';
}

export type PostingField = 'location' | 'salary' | 'responsibilities' | 'requirements' | 'benefits';

/**
 * Valores en la forma del contrato (job-posting.ts). Lo que no se puede convertir se marca como
 * inválido (el esquema del paso lo rechaza y la UI explica el campo).
 */
export function postingValues(form: PostingForm) {
  const location = locationValue(form);
  const salary = salaryValue(form);
  return {
    workplaceType: form.workplaceType,
    employmentType: form.employmentType,
    // Un valor inválido se manda tal cual para que el esquema lo marque en su campo.
    location: location === 'invalid' ? { country: form.country, city: form.city } : location,
    salary:
      salary === 'invalid'
        ? { min: form.salaryMin, max: form.salaryMax, currency: form.currency, period: form.period }
        : salary,
    showSalary: salary !== null && salary !== 'invalid' && form.showSalary,
    responsibilities: [...form.responsibilities],
    requirements: [...form.requirements],
    benefits: [...form.benefits],
  };
}

const postingPatchSchema = jobPatchSchema.pick({
  workplaceType: true,
  employmentType: true,
  location: true,
  salary: true,
  showSalary: true,
  responsibilities: true,
  requirements: true,
  benefits: true,
});

/** Cuerpo del PATCH de solo publicación, validado con el contrato; null si algo no vale. */
export function postingPatch(form: PostingForm): JobPatch | null {
  const parsed = postingPatchSchema.safeParse(postingValues(form));
  return parsed.success ? parsed.data : null;
}

/** Campo del contrato que contiene una clave del formulario (para borrar su error al editar). */
export function postingFieldOf(
  key: string,
): PostingField | 'workplaceType' | 'employmentType' | 'showSalary' {
  switch (key) {
    case 'country':
    case 'city':
      return 'location';
    case 'salaryEnabled':
    case 'salaryMin':
    case 'salaryMax':
    case 'currency':
    case 'period':
      return 'salary';
    case 'workplaceType':
    case 'employmentType':
    case 'showSalary':
    case 'responsibilities':
    case 'requirements':
    case 'benefits':
      return key;
    default:
      return 'salary';
  }
}

/** Errores de publicación por campo (para la ficha, que valida sin el asistente). */
export function postingProblems(form: PostingForm): Partial<Record<PostingField, true>> {
  const problems: Partial<Record<PostingField, true>> = {};
  if (locationValue(form) === 'invalid') problems.location = true;
  if (salaryValue(form) === 'invalid') problems.salary = true;
  return problems;
}

/** Normaliza un punto de lista (una línea, 2 a 200 caracteres) o null si no vale. */
export function normalizePostingItem(raw: string): string | null {
  const parsed = postingItemSchema.safeParse(raw.replace(/\s+/g, ' '));
  return parsed.success ? parsed.data : null;
}
