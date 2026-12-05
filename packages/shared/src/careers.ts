import { z } from 'zod';
import {
  APPLICATION_LINK_MAX,
  APPLICATION_LINKS_MAX,
  APPLICATION_MOTIVATION_MAX,
  APPLICATION_NAME_MAX,
  LOGO_VERSION_PATTERN,
  ORG_SLUG_PARAM_PATTERN,
} from './enum-values.js';
import { localeSchema } from './auth.js';
import { pageQueryFields, pageSchema } from './pagination.js';
import {
  candidateProfileSchema,
  interviewSchema,
  jobLevelSchema,
  profileStatusSchema,
} from './hiring.js';
import { jobCategorySchema } from './roles.js';
import { evaluationModeSchema } from './technical-interview-protocol.js';
import {
  countryCodeSchema,
  currencyCodeSchema,
  employmentTypeSchema,
  salaryPeriodSchema,
  workplaceTypeSchema,
} from './job-posting.js';

/**
 * Contrato de la página pública de empleos y de las aplicaciones (careers).
 *
 * Público (sin sesión; la web llama a /api/v1/... por el rewrite same-origin o desde el servidor):
 * - GET  /v1/careers/:orgSlug                         -> 200 publicCareersPage | 404 (desconocida,
 *                                                         suspendida o demo: el mismo 404)
 * - GET  /v1/careers/:orgSlug/jobs/:jobId             -> 200 publicJobDetail | 404 (no publicada,
 *                                                         cerrada o de otra empresa: el mismo 404)
 * - POST /v1/careers/:orgSlug/jobs/:jobId/applications  multipart (applicationForm + cv PDF)
 *                                                       -> 202 applicationReceived SIEMPRE que la
 *        vacante sea pública y el formulario válido: nueva, duplicada o con el correo limitado dan
 *        la misma respuesta (sin enumeración). 400 captcha_failed sin Turnstile válido.
 * - POST /v1/careers/applications/confirm   body applicationTokenRequest -> 200 applicationConfirmed
 *                                                         | 400 (link inválido, usado o vencido)
 * - POST /v1/careers/applications/delete    body applicationTokenRequest -> 202 applicationDeletion
 * - GET  /v1/careers/:orgSlug/logo?v=          -> 200 image/png|jpeg|webp (logo ya validado y sin
 *                                                         metadatos; nunca una URL del usuario) | 404
 * - GET  /v1/careers-sitemap?page=N            -> 200 careersSitemapPage (solo empresas activas no
 *                                                         demo y vacantes publicadas Y abiertas)
 *
 * Empresa (cookie hm_at, OWNER o RECRUITER salvo que se indique; anti-BOLA por :orgId):
 * - GET  /v1/orgs/:orgId/careers                      -> 200 careersSettings
 * - PUT  /v1/orgs/:orgId/careers   body careersSettingsInput (solo OWNER) -> 200 careersSettings
 *                                                         | 409 slug en uso
 * - PUT  /v1/orgs/:orgId/careers/profile  body careersProfileInput (solo OWNER) -> 200 careersSettings
 * - PUT  /v1/orgs/:orgId/careers/logo     multipart `logo` PNG/JPEG/WebP <= 1 MB (solo OWNER)
 *                                                         -> 200 careersSettings | 413 | 415 | 422
 * - DELETE /v1/orgs/:orgId/careers/logo   (solo OWNER) -> 200 careersSettings
 * - POST /v1/orgs/:orgId/jobs/:jobId/publish  body jobPublishInput -> 200 job (publicar exige OPEN)
 * - GET  /v1/orgs/:orgId/applications?jobId=&status=&cursor=&limit=
 *                                                    -> 200 applicationList (solo confirmadas,
 *                                                       paginada por confirmación desc, ver pagination.ts)
 * - GET  /v1/orgs/:orgId/applications/summary         -> 200 applicationSummary
 * - GET  /v1/orgs/:orgId/applications/:applicationId  -> 200 application
 * - POST /v1/orgs/:orgId/applications/:applicationId/review  -> 200 application (NEW -> REVIEWED)
 * - POST /v1/orgs/:orgId/applications/:applicationId/invite  -> 201 applicationInvited (crea la
 *                                                         entrevista con el flujo de siempre)
 * - POST /v1/orgs/:orgId/applications/:applicationId/reject  -> 200 application (descartar)
 */

/** Versión del texto de consentimiento del formulario. Cambia si cambia el texto. */
export const CAREERS_CONSENT_VERSION = 'careers-2026-12';

/** Vida del link de confirmación y de la aplicación sin confirmar (después se purga con su CV). */
export const APPLICATION_CONFIRM_TTL_SECONDS = 48 * 60 * 60;

// Topes del formulario: viven en enum-values.ts (sin zod; el formulario del navegador los usa).
/** Extracto de la descripción en la lista pública. */
export const PUBLIC_JOB_EXCERPT_MAX = 220;

// Sin caracteres de control salvo salto de línea y tabulador (lista blanca de texto libre).
// eslint-disable-next-line no-control-regex -- se buscan justo los caracteres de control.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// En una línea (nombre) tampoco saltos ni tabuladores.
// eslint-disable-next-line no-control-regex -- se buscan justo los caracteres de control.
const LINE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/**
 * Slug público de la empresa (editable por el OWNER): minúsculas, números y guiones simples,
 * de 3 a 48 caracteres, sin guion al inicio ni al final.
 */
export const ORG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Segmentos fijos bajo /careers (confirmar y borrar datos): ninguna empresa puede tomarlos. */
export const RESERVED_ORG_SLUGS: readonly string[] = ['confirm', 'delete', 'sitemap'];
export const orgSlugInputSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(48)
  .regex(ORG_SLUG_PATTERN, 'must use lowercase letters, numbers and single hyphens')
  .refine((value) => !RESERVED_ORG_SLUGS.includes(value), { error: 'reserved slug' });

/**
 * Slug que llega en la URL pública. Más amplio que el de edición: acepta los slugs generados al
 * registrar la empresa (pueden traer "--"). Cualquier otra cosa es 404 sin tocar la base.
 */
export const orgSlugParamSchema = z.string().regex(ORG_SLUG_PARAM_PATTERN);

// ---------- Público ----------

// ---------- Marca de la empresa (perfil público) ----------

export const ORG_ABOUT_MAX = 600;
export const ORG_WEBSITE_MAX = 200;
export const ORG_INDUSTRY_MAX = 60;
/** Logo: solo raster (nunca SVG: puede llevar scripts). Se valida por magic bytes y MIME. */
export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MAX_DIMENSION = 2048;
export const LOGO_MIN_DIMENSION = 32;
export const LOGO_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const logoMimeTypeSchema = z.enum(LOGO_MIME_TYPES);
export type LogoMimeType = z.infer<typeof logoMimeTypeSchema>;

export const companySizeSchema = z.enum([
  'SIZE_1_10',
  'SIZE_11_50',
  'SIZE_51_200',
  'SIZE_201_1000',
  'SIZE_1001_5000',
  'SIZE_5000_PLUS',
]);
export type CompanySize = z.infer<typeof companySizeSchema>;
export const COMPANY_SIZES = companySizeSchema.options;

/**
 * Sitio web de la empresa: solo https con dominio (sin credenciales ni puertos raros). Es texto
 * que se pinta como enlace con rel="noopener noreferrer nofollow"; el servidor NUNCA lo visita.
 */
export const orgWebsiteSchema = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .max(ORG_WEBSITE_MAX)
  .refine(
    (value) => {
      const url = new URL(value);
      return url.username === '' && url.password === '' && url.port === '';
    },
    { error: 'invalid website' },
  );

/** Perfil editable por el OWNER. Lista blanca estricta; '' o null borran el campo. */
export const careersProfileInputSchema = z.strictObject({
  about: z
    .string()
    .trim()
    .max(ORG_ABOUT_MAX)
    .refine((value) => !CONTROL_CHARS.test(value), { error: 'invalid characters' })
    .nullable()
    .transform((value) => (value === null || value === '' ? null : value)),
  website: z
    .preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.string())
    .pipe(z.union([z.literal(''), orgWebsiteSchema]))
    .nullable()
    .transform((value) => (value === null || value === '' ? null : value)),
  size: companySizeSchema.nullable(),
  industry: z
    .string()
    .trim()
    .max(ORG_INDUSTRY_MAX)
    .refine((value) => !LINE_CONTROL_CHARS.test(value), { error: 'invalid characters' })
    .nullable()
    .transform((value) => (value === null || value === '' ? null : value)),
});
export type CareersProfileInput = z.input<typeof careersProfileInputSchema>;
export type CareersProfileValues = z.output<typeof careersProfileInputSchema>;

export const careersProfileSchema = z.object({
  about: z.string().nullable(),
  website: z.string().nullable(),
  size: companySizeSchema.nullable(),
  industry: z.string().nullable(),
  logoVersion: z.string().regex(LOGO_VERSION_PATTERN).nullable(),
  // Las dimensiones del logo ya no salen de la API (solo servían para Google for Jobs). Las
  // columnas siguen en la base y se llenan al subir (migraciones solo aditivas); una API anterior
  // que aún las mande no rompe: z.object descarta las llaves de más.
});
export type CareersProfile = z.infer<typeof careersProfileSchema>;

export const EMPTY_CAREERS_PROFILE: CareersProfile = {
  about: null,
  website: null,
  size: null,
  industry: null,
  logoVersion: null,
};

export const publicOrganizationSchema = z.object({
  name: z.string(),
  slug: z.string(),
  // Marca (opcional; con default para tolerar una API anterior durante un despliegue).
  about: z.string().nullable().default(null),
  website: z.string().nullable().default(null),
  size: companySizeSchema.nullable().default(null),
  industry: z.string().nullable().default(null),
  logoVersion: z.string().regex(LOGO_VERSION_PATTERN).nullable().default(null),
});
export type PublicOrganization = z.infer<typeof publicOrganizationSchema>;

const publicLocationSchema = z.object({ country: countryCodeSchema, city: z.string().nullable() });

/**
 * Salario público de una vacante. Solo sale de la API si la empresa marcó "mostrar salario" (la
 * misma regla para la lista, el detalle y el insertable: publicSalaryOf en la API); si no, null.
 */
export const publicSalarySchema = z.object({
  min: z.number(),
  max: z.number(),
  currency: currencyCodeSchema,
  period: salaryPeriodSchema,
});

/** Solo datos pensados para publicar: nada de pesos, preguntas, personas ni reclutadores. */
export const publicJobSummarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  category: jobCategorySchema,
  level: jobLevelSchema,
  language: localeSchema,
  stack: z.array(z.string()),
  excerpt: z.string(),
  postedAt: z.iso.datetime(),
  // Publicación (careers polish): todo opcional.
  workplaceType: workplaceTypeSchema.nullable().default(null),
  employmentType: employmentTypeSchema.nullable().default(null),
  location: publicLocationSchema.nullable().default(null),
  // Resumen público para las filas (fase A2). Con default: una API anterior no los manda y la
  // página sigue funcionando durante un despliegue (sin modo, sin salario).
  /** Qué sigue a la conversación por voz (reto o entrevista técnica). */
  process: evaluationModeSchema.nullable().default(null),
  /** Solo si la vacante marcó "mostrar salario"; si no, null (nunca sale de la API). */
  salary: publicSalarySchema.nullable().default(null),
});
export type PublicJobSummary = z.infer<typeof publicJobSummarySchema>;

/**
 * Vacantes que trae la página pública de una empresa (las más recientes). La búsqueda y las facetas
 * corren en el navegador sobre esta lista; si hay más, `totalJobs` lo dice (nunca se ocultan en
 * silencio).
 */
export const CAREERS_PAGE_JOBS_MAX = 100;

/** Beneficios distintos que resume la página de la empresa (los más repetidos). */
export const CAREERS_BENEFITS_SUMMARY_MAX = 9;

/**
 * Un beneficio de las vacantes de la página: la etiqueta (normalizada: sin espacios de más, y la
 * primera forma escrita cuando difieren en mayúsculas) y en cuántas vacantes aparece.
 */
export const benefitSummarySchema = z.object({
  label: z.string(),
  count: z.number().int().positive(),
});
export type BenefitSummary = z.infer<typeof benefitSummarySchema>;

export const publicCareersPageSchema = z.object({
  organization: publicOrganizationSchema,
  jobs: z.array(publicJobSummarySchema),
  // Total de vacantes publicadas y abiertas (puede superar `jobs`). Opcional: una API anterior
  // no lo manda y entonces se toma el largo de `jobs`.
  totalJobs: z.number().int().min(0).optional(),
  // Beneficios de las vacantes de `jobs`, de más a menos repetido (hasta 9). Con default: una API
  // anterior no lo manda y la sección de beneficios simplemente no se pinta.
  benefitsSummary: z.array(benefitSummarySchema).max(CAREERS_BENEFITS_SUMMARY_MAX).default([]),
});
export type PublicCareersPage = z.infer<typeof publicCareersPageSchema>;

export const publicJobDetailSchema = z.object({
  organization: publicOrganizationSchema,
  job: publicJobSummarySchema.omit({ excerpt: true }).extend({
    description: z.string(),
    /** Qué sigue a la conversación por voz (para explicar el proceso; no es dato interno). */
    process: evaluationModeSchema,
    responsibilities: z.array(z.string()).default([]),
    requirements: z.array(z.string()).default([]),
    benefits: z.array(z.string()).default([]),
  }),
  consentVersion: z.string(),
});
export type PublicJobDetail = z.infer<typeof publicJobDetailSchema>;

/** URLs por hoja del sitemap: muy por debajo del tope de 50 000 de los buscadores. */
export const CAREERS_SITEMAP_PAGE_SIZE = 5000;
export const careersSitemapQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(0).max(10_000).default(0),
});

/**
 * Una hoja del sitemap de careers: vacantes publicadas Y abiertas de empresas activas no demo,
 * ordenadas por empresa. `orgs` trae la página de cada empresa cuya primera vacante cae en esta
 * hoja (así cada empresa aparece una sola vez en todo el sitemap).
 */
export const careersSitemapPageSchema = z.object({
  page: z.number().int().min(0),
  pageCount: z.number().int().min(0),
  orgs: z.array(z.object({ slug: orgSlugParamSchema, lastModified: z.iso.datetime() })),
  jobs: z.array(
    z.object({ slug: orgSlugParamSchema, jobId: z.uuid(), lastModified: z.iso.datetime() }),
  ),
});
export type CareersSitemapPage = z.infer<typeof careersSitemapPageSchema>;

/** Un campo de texto opcional de multipart: '' cuenta como ausente. */
const optionalField = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const linkSchema = z
  .url({ protocol: /^https?$/, hostname: z.regexes.domain })
  .max(APPLICATION_LINK_MAX);

/**
 * Campos del formulario de aplicación (multipart; todos llegan como texto). Lista blanca estricta.
 * Los links son texto: el servidor NUNCA los visita (sin SSRF); solo se aceptan http(s) con
 * dominio para que la UI del reclutador no pinte esquemas peligrosos.
 */
export const applicationFormSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(2)
    .max(APPLICATION_NAME_MAX)
    .refine((value) => !LINE_CONTROL_CHARS.test(value), { error: 'invalid characters' }),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  /** Hasta 3 links separados por salto de línea. */
  links: optionalField(
    z
      .string()
      .max((APPLICATION_LINK_MAX + 2) * APPLICATION_LINKS_MAX)
      .transform((value) =>
        value
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0),
      )
      .pipe(z.array(linkSchema).max(APPLICATION_LINKS_MAX)),
  ).transform((value) => value ?? []),
  motivation: optionalField(
    z
      .string()
      .trim()
      .max(APPLICATION_MOTIVATION_MAX)
      .refine((value) => !CONTROL_CHARS.test(value), { error: 'invalid characters' }),
  ),
  /** Consentimiento explícito: la casilla debe venir marcada y con la versión vigente. */
  consent: z.literal('true'),
  consentVersion: z.literal(CAREERS_CONSENT_VERSION),
  turnstileToken: optionalField(z.string().max(2048)),
  locale: optionalField(localeSchema).transform((value) => value ?? 'es'),
});
export type ApplicationForm = z.output<typeof applicationFormSchema>;

/** Respuesta neutra del alta: idéntica para nueva, duplicada o limitada. */
export const applicationReceivedSchema = z.object({ status: z.literal('received') });
export type ApplicationReceived = z.infer<typeof applicationReceivedSchema>;

/** Token opaco de un solo uso (confirmación o borrado). Se compara por su SHA-256. */
export const applicationTokenRequestSchema = z.strictObject({
  token: z
    .string()
    .min(32)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
});
export type ApplicationTokenRequest = z.infer<typeof applicationTokenRequestSchema>;

export const applicationConfirmedSchema = z.object({
  status: z.literal('confirmed'),
  organizationName: z.string(),
  jobTitle: z.string(),
});
export type ApplicationConfirmed = z.infer<typeof applicationConfirmedSchema>;

export const applicationDeletionSchema = z.object({ status: z.literal('deletion_scheduled') });
export type ApplicationDeletion = z.infer<typeof applicationDeletionSchema>;

// ---------- Empresa ----------

export const careersSettingsSchema = z.object({
  slug: z.string(),
  /** Vacantes publicadas y abiertas (las que se ven en la página). */
  publishedJobs: z.number().int().min(0),
  /** false en una empresa demo: la página pública no existe. */
  available: z.boolean(),
  /** Marca de la página pública (logo, sobre nosotros, sitio, tamaño, industria). */
  profile: careersProfileSchema.default(EMPTY_CAREERS_PROFILE),
});
export type CareersSettings = z.infer<typeof careersSettingsSchema>;

export const careersSettingsInputSchema = z.strictObject({ slug: orgSlugInputSchema });
export type CareersSettingsInput = z.infer<typeof careersSettingsInputSchema>;

export const jobPublishInputSchema = z.strictObject({ published: z.boolean() });
export type JobPublishInput = z.infer<typeof jobPublishInputSchema>;

export const applicationStatusSchema = z.enum([
  'PENDING_CONFIRMATION',
  'NEW',
  'REVIEWED',
  'INVITED',
  'REJECTED',
]);
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;

/** Estados visibles en la bandeja (las pendientes de confirmar no existen para la empresa). */
export const inboxStatusSchema = z.enum(['NEW', 'REVIEWED', 'INVITED', 'REJECTED']);
export type InboxStatus = z.infer<typeof inboxStatusSchema>;

export const applicationListQuerySchema = z.strictObject({
  jobId: z.uuid().optional(),
  status: inboxStatusSchema.optional(),
  ...pageQueryFields,
});
export type ApplicationListQuery = z.infer<typeof applicationListQuerySchema>;

/**
 * Señal de ajuste heurística y gratuita (sin IA): stack de la vacante contra las habilidades del
 * perfil ya extraído y seniority del perfil contra el nivel de la vacante. Orientativa.
 */
export const applicationFitSchema = z.object({
  matchedSkills: z.array(z.string()),
  stackSize: z.number().int().min(0),
  seniority: z.enum(['match', 'below', 'above']),
});
export type ApplicationFit = z.infer<typeof applicationFitSchema>;

export const applicationSchema = z.object({
  id: z.uuid(),
  jobId: z.uuid(),
  jobTitle: z.string(),
  candidateId: z.uuid().nullable(),
  /** El candidato vinculado está archivado (#63): invitar exige restaurarlo antes. */
  candidateArchived: z.boolean(),
  interviewId: z.uuid().nullable(),
  status: inboxStatusSchema,
  name: z.string(),
  email: z.string(),
  links: z.array(z.string()),
  motivation: z.string().nullable(),
  locale: localeSchema,
  submittedAt: z.iso.datetime(),
  confirmedAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  hasCv: z.boolean(),
  profileStatus: profileStatusSchema.nullable(),
  profile: candidateProfileSchema.nullable(),
  /** Cuota de IA agotada al confirmar: el perfil espera en cola (no se pierde ni se salta). */
  profileQueued: z.boolean(),
  fit: applicationFitSchema.nullable(),
});
export type Application = z.infer<typeof applicationSchema>;

export const applicationListSchema = pageSchema(applicationSchema);
export const applicationSummarySchema = z.object({ newCount: z.number().int().min(0) });
export type ApplicationSummary = z.infer<typeof applicationSummarySchema>;

export const applicationInvitedSchema = z.object({
  application: applicationSchema,
  interview: interviewSchema,
});
export type ApplicationInvited = z.infer<typeof applicationInvitedSchema>;
