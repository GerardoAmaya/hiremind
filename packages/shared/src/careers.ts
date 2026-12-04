import { z } from 'zod';
import { localeSchema } from './auth.js';
import {
  candidateProfileSchema,
  interviewSchema,
  jobLevelSchema,
  profileStatusSchema,
} from './hiring.js';
import { jobCategorySchema } from './roles.js';
import { evaluationModeSchema } from './technical-interview-protocol.js';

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
 *
 * Empresa (cookie hm_at, OWNER o RECRUITER salvo que se indique; anti-BOLA por :orgId):
 * - GET  /v1/orgs/:orgId/careers                      -> 200 careersSettings
 * - PUT  /v1/orgs/:orgId/careers   body careersSettingsInput (solo OWNER) -> 200 careersSettings
 *                                                         | 409 slug en uso
 * - POST /v1/orgs/:orgId/jobs/:jobId/publish  body jobPublishInput -> 200 job (publicar exige OPEN)
 * - GET  /v1/orgs/:orgId/applications?jobId=&status=  -> 200 applicationList (solo confirmadas)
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

export const APPLICATION_NAME_MAX = 120;
export const APPLICATION_MOTIVATION_MAX = 1000;
export const APPLICATION_LINKS_MAX = 3;
export const APPLICATION_LINK_MAX = 300;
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
export const RESERVED_ORG_SLUGS: readonly string[] = ['confirm', 'delete'];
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
export const orgSlugParamSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/);

// ---------- Público ----------

export const publicOrganizationSchema = z.object({ name: z.string(), slug: z.string() });
export type PublicOrganization = z.infer<typeof publicOrganizationSchema>;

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
});
export type PublicJobSummary = z.infer<typeof publicJobSummarySchema>;

export const publicCareersPageSchema = z.object({
  organization: publicOrganizationSchema,
  jobs: z.array(publicJobSummarySchema),
});
export type PublicCareersPage = z.infer<typeof publicCareersPageSchema>;

export const publicJobDetailSchema = z.object({
  organization: publicOrganizationSchema,
  job: publicJobSummarySchema.omit({ excerpt: true }).extend({
    description: z.string(),
    /** Qué sigue a la conversación por voz (para explicar el proceso; no es dato interno). */
    process: evaluationModeSchema,
  }),
  consentVersion: z.string(),
});
export type PublicJobDetail = z.infer<typeof publicJobDetailSchema>;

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

export const applicationListSchema = z.object({ items: z.array(applicationSchema) });
export const applicationSummarySchema = z.object({ newCount: z.number().int().min(0) });
export type ApplicationSummary = z.infer<typeof applicationSummarySchema>;

export const applicationInvitedSchema = z.object({
  application: applicationSchema,
  interview: interviewSchema,
});
export type ApplicationInvited = z.infer<typeof applicationInvitedSchema>;
