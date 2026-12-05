import { z } from 'zod';
import { WORKPLACE_TYPE_VALUES } from './enum-values.js';

/**
 * Datos de publicación de una vacante (careers polish): modalidad, ubicación, tipo de contrato,
 * rango salarial opcional y listas estructuradas (responsabilidades, requisitos y beneficios).
 * Todo es opcional y compatible hacia atrás: una vacante vieja no trae nada de esto.
 *
 * Lista blanca estricta: países ISO 3166-1 alfa-2 y monedas ISO 4217 de listas cerradas; textos
 * cortos sin caracteres de control. El salario solo se publica si la empresa lo marca.
 */

export const workplaceTypeSchema = z.enum(WORKPLACE_TYPE_VALUES);
export type WorkplaceType = z.infer<typeof workplaceTypeSchema>;
export const WORKPLACE_TYPES = workplaceTypeSchema.options;

export const employmentTypeSchema = z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP']);
export type EmploymentType = z.infer<typeof employmentTypeSchema>;
export const EMPLOYMENT_TYPES = employmentTypeSchema.options;

export const salaryPeriodSchema = z.enum(['MONTH', 'YEAR']);
export type SalaryPeriod = z.infer<typeof salaryPeriodSchema>;

/** ISO 3166-1 alfa-2 (códigos asignados). El nombre visible sale de Intl.DisplayNames. */
// prettier-ignore
export const COUNTRY_CODES = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS',
  'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN',
  'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE',
  'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF',
  'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM',
  'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM',
  'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC',
  'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK',
  'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA',
  'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG',
  'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS',
  'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO',
  'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI',
  'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
] as const;
export type CountryCode = (typeof COUNTRY_CODES)[number];
export const countryCodeSchema = z.enum(COUNTRY_CODES);

/**
 * ISO 4217: monedas en circulación más usadas para publicar salarios (toda Latinoamérica, Europa,
 * Norteamérica y las principales de Asia, África y Oceanía). Lista cerrada.
 */
// prettier-ignore
export const CURRENCY_CODES = [
  'USD', 'EUR', 'MXN', 'GTQ', 'HNL', 'NIO', 'CRC', 'PAB', 'DOP', 'CUP', 'JMD', 'TTD', 'BBD',
  'BSD', 'BZD', 'HTG', 'COP', 'VES', 'PEN', 'BOB', 'CLP', 'ARS', 'UYU', 'PYG', 'BRL', 'GYD',
  'SRD', 'CAD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'ISK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN',
  'RSD', 'UAH', 'TRY', 'ILS', 'AED', 'SAR', 'QAR', 'KWD', 'EGP', 'MAD', 'NGN', 'KES', 'GHS',
  'ZAR', 'INR', 'PKR', 'BDT', 'LKR', 'CNY', 'HKD', 'TWD', 'JPY', 'KRW', 'SGD', 'MYR', 'THB',
  'IDR', 'PHP', 'VND', 'AUD', 'NZD',
] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];
export const currencyCodeSchema = z.enum(CURRENCY_CODES);

export const POSTING_LIST_MAX_ITEMS = 12;
export const POSTING_LIST_ITEM_MAX = 200;
export const LOCATION_CITY_MAX = 80;
/** Tope del salario (en unidades de la moneda): cubre monedas de valor bajo sin desbordar Int. */
export const SALARY_MAX = 2_000_000_000;

// eslint-disable-next-line no-control-regex -- se buscan justo los caracteres de control.
const LINE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/** Ciudad: letras (cualquier alfabeto), espacios y puntuación de nombres propios. */
export const CITY_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}\p{Zs}.'’,()-]*$/u;

export const citySchema = z
  .string()
  .trim()
  .min(2)
  .max(LOCATION_CITY_MAX)
  .regex(CITY_PATTERN, 'invalid city');

export const jobLocationSchema = z.strictObject({
  country: countryCodeSchema,
  city: citySchema.nullable(),
});
export type JobLocation = z.infer<typeof jobLocationSchema>;

export const salaryRangeSchema = z
  .strictObject({
    min: z.number().int().min(0).max(SALARY_MAX),
    max: z.number().int().min(0).max(SALARY_MAX),
    currency: currencyCodeSchema,
    period: salaryPeriodSchema,
  })
  .refine((salary) => salary.min <= salary.max, {
    path: ['max'],
    error: 'max must be greater than or equal to min',
  })
  .refine((salary) => salary.max > 0, { path: ['max'], error: 'max must be positive' });
export type SalaryRange = z.infer<typeof salaryRangeSchema>;

/** Un punto de una lista (responsabilidad, requisito o beneficio): una línea corta de texto. */
export const postingItemSchema = z
  .string()
  .trim()
  .min(2)
  .max(POSTING_LIST_ITEM_MAX)
  .refine((value) => !LINE_CONTROL_CHARS.test(value), { error: 'invalid characters' });

export const postingListSchema = z.array(postingItemSchema).max(POSTING_LIST_MAX_ITEMS);

/** Campos editables de publicación (sin defaults: base del alta y del PATCH de una vacante). */
export const jobPostingFields = {
  workplaceType: workplaceTypeSchema.nullable(),
  employmentType: employmentTypeSchema.nullable(),
  location: jobLocationSchema.nullable(),
  salary: salaryRangeSchema.nullable(),
  /** El salario solo se publica con esta marca (y si hay salario). */
  showSalary: z.boolean(),
  responsibilities: postingListSchema,
  requirements: postingListSchema,
  benefits: postingListSchema,
};

/** Valores por defecto de una vacante sin datos de publicación. */
export const EMPTY_JOB_POSTING = {
  workplaceType: null,
  employmentType: null,
  location: null,
  salary: null,
  showSalary: false,
  responsibilities: [],
  requirements: [],
  benefits: [],
} as const satisfies {
  [K in keyof typeof jobPostingFields]: z.infer<(typeof jobPostingFields)[K]>;
};

/** Respuestas: tolerantes con una API anterior durante un despliegue (todo con default). */
export const jobPostingResponseFields = {
  workplaceType: workplaceTypeSchema.nullable().default(null),
  employmentType: employmentTypeSchema.nullable().default(null),
  location: z
    .object({ country: countryCodeSchema, city: z.string().nullable() })
    .nullable()
    .default(null),
  salary: z
    .object({
      min: z.number(),
      max: z.number(),
      currency: currencyCodeSchema,
      period: salaryPeriodSchema,
    })
    .nullable()
    .default(null),
  showSalary: z.boolean().default(false),
  responsibilities: z.array(z.string()).default([]),
  requirements: z.array(z.string()).default([]),
  benefits: z.array(z.string()).default([]),
};
