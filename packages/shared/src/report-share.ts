import { z } from 'zod';
import { localeSchema } from './auth.js';
import { challengeTemplateKeySchema } from './challenge.js';
import { hiringDecisionSchema, jobLevelSchema } from './hiring.js';
import {
  reportFindingSchema,
  reportPartKeySchema,
  reportPartSchema,
  verdictSchema,
} from './report.js';
import { DEFAULT_EVALUATION_MODE, evaluationModeSchema } from './technical-interview-protocol.js';

const isoDate = z.iso.datetime();
const score100 = z.number().min(0).max(100);

/**
 * Compartir el informe: enlace de solo lectura que vence, más PDF por impresión del navegador.
 *
 * Participantes: web (reclutador y la página pública /r/[token]) y apps/api.
 *
 * Token: 32 bytes aleatorios en base64url (43 caracteres), opaco. En la base solo se guarda su
 * SHA-256 (`ReportShare.tokenHash`, como invitaciones y magic links); el token completo viaja UNA
 * vez, en la respuesta al crearlo, y la web arma el enlace `{origen}/r/{token}`.
 *
 * Rutas del reclutador (cookie hm_at, OWNER o RECRUITER; anti-BOLA por :orgId y por fila; otra
 * empresa -> 404):
 * - POST   /v1/orgs/:orgId/interviews/:interviewId/report/shares
 *          body reportShareCreateRequest                           -> 201 reportShareCreated
 *          409 si el informe no está READY o el candidato pidió borrar sus datos (o ya se purgaron).
 *          409 si ya hay REPORT_SHARE_MAX_ACTIVE enlaces vivos. Rate limit `reportShareCreate`
 *          (por usuario). AuditLog `report.share_created` (sin token ni hash).
 * - GET    /v1/orgs/:orgId/interviews/:interviewId/report/shares  -> 200 reportShareList
 *          (más reciente primero; vivos, vencidos y revocados de los últimos REPORT_SHARE_HISTORY).
 * - DELETE /v1/orgs/:orgId/interviews/:interviewId/report/shares/:shareId -> 204
 *          Revoca (idempotente). AuditLog `report.share_revoked`.
 *
 * Ruta pública (sin sesión; el token va en el BODY para que no quede en logs de URL):
 * - POST /v1/public/report-shares/view  body reportShareViewRequest -> 200 sharedReportView
 *        Token desconocido, con formato inválido, vencido, revocado, empresa suspendida o demo
 *        vencida, informe no READY, o candidato que pidió borrar sus datos: SIEMPRE el mismo 404
 *        genérico `{ error: 'not_found', message: 'Link not available' }` (sin pistas para
 *        enumerar). Rate limit `reportShareView` (por IP). Cuenta el acceso (`lastViewedAt`,
 *        `viewCount`) sin guardar IP ni datos de quien abre. Cache-Control: no-store,
 *        X-Robots-Tag: noindex, Referrer-Policy: no-referrer.
 *
 * Privacidad: la vista pública lleva el nombre del candidato y nada más de su persona (sin email,
 * teléfono, CV ni audio; las citas van como texto). Sin datos internos (ids de llamadas de IA,
 * modelo, prompt, ajustes con motivo, resumen al candidato). "Borrar mis datos" y la purga por
 * retención borran sus enlaces. La decisión de contratación (etiqueta y fecha; nunca el motivo ni
 * quién decidió) solo se muestra si el enlace se creó con `includeDecision` (por defecto no): un
 * enlace ya enviado no empieza a revelar el resultado del candidato.
 *
 * PDF: la web imprime con window.print() y una hoja de estilos de impresión (A4, tema claro con
 * los tokens, sin navegación ni botones). Sin servicio de navegador headless.
 */

/** Vigencias permitidas (días) y la de por defecto. */
export const REPORT_SHARE_TTL_DAYS = [1, 7, 30] as const;
export const REPORT_SHARE_DEFAULT_TTL_DAYS = 7;
/** Enlaces vivos (sin vencer ni revocar) por informe. */
export const REPORT_SHARE_MAX_ACTIVE = 10;
/** Enlaces que devuelve el listado (los más recientes). */
export const REPORT_SHARE_HISTORY = 50;
/** Ruta pública de la web (la arma el cliente con su propio origen). */
export const REPORT_SHARE_PATH = '/r';

export const reportShareTtlSchema = z.union([z.literal(1), z.literal(7), z.literal(30)]);
export type ReportShareTtl = z.infer<typeof reportShareTtlSchema>;

export const reportShareCreateRequestSchema = z.strictObject({
  expiresInDays: reportShareTtlSchema,
  /** Mostrar la decisión de contratación (etiqueta y fecha) en la página pública. Por defecto no. */
  includeDecision: z.boolean().default(false),
});
export type ReportShareCreateRequest = z.infer<typeof reportShareCreateRequestSchema>;
export type ReportShareCreateInput = z.input<typeof reportShareCreateRequestSchema>;

export const reportShareStatusSchema = z.enum(['active', 'expired', 'revoked']);
export type ReportShareStatus = z.infer<typeof reportShareStatusSchema>;

export const reportShareSchema = z.object({
  id: z.uuid(),
  status: reportShareStatusSchema,
  createdAt: isoDate,
  expiresAt: isoDate,
  revokedAt: isoDate.nullable(),
  lastViewedAt: isoDate.nullable(),
  viewCount: z.number().int().nonnegative(),
  /** Si el enlace muestra la decisión de contratación. */
  includeDecision: z.boolean().default(false),
});
export type ReportShare = z.infer<typeof reportShareSchema>;

/** Token opaco: el mismo formato que generateOpaqueToken (43 caracteres base64url). */
export const reportShareTokenSchema = z
  .string()
  .length(43)
  .regex(/^[A-Za-z0-9_-]+$/);

/** Respuesta al crear: el único momento en que viaja el token completo. */
export const reportShareCreatedSchema = reportShareSchema.extend({
  token: reportShareTokenSchema,
});
export type ReportShareCreated = z.infer<typeof reportShareCreatedSchema>;

export const reportShareListSchema = z.object({
  items: z.array(reportShareSchema).max(REPORT_SHARE_HISTORY),
});
export type ReportShareList = z.infer<typeof reportShareListSchema>;

/** El body se valida en lista blanca; un token con otro formato recibe el mismo 404 genérico. */
export const reportShareViewRequestSchema = z.strictObject({
  token: z.string().max(256),
});
export type ReportShareViewRequest = z.infer<typeof reportShareViewRequestSchema>;

/**
 * Lo que ve quien abre el enlace: el informe sin datos internos. Las partes van tal cual las
 * guarda el informe (una parte nueva aparece sin tocar este contrato).
 */
export const sharedReportViewSchema = z.object({
  language: localeSchema,
  template: challengeTemplateKeySchema.nullable(),
  /** Modo de la vacante: reto (4 partes) o entrevista técnica (conductual + técnica). */
  evaluationMode: evaluationModeSchema.default(DEFAULT_EVALUATION_MODE),
  organizationName: z.string(),
  candidate: z.object({ name: z.string() }),
  job: z.object({ title: z.string(), level: jobLevelSchema }),
  parts: z.array(reportPartSchema),
  score: score100.nullable(),
  renormalized: z.boolean(),
  missingParts: z.array(reportPartKeySchema),
  verdict: verdictSchema.nullable(),
  needsHumanReview: z.boolean(),
  narrative: z
    .object({
      justification: z.string(),
      strengths: z.array(reportFindingSchema),
      concerns: z.array(reportFindingSchema),
    })
    .nullable(),
  generatedAt: isoDate.nullable(),
  /**
   * Decisión de contratación y su fecha, solo si el enlace se creó con `includeDecision` (si no,
   * PENDING y null). NUNCA el motivo interno ni quién decidió: el enlace se puede reenviar fuera
   * de la empresa.
   */
  decision: hiringDecisionSchema.default('PENDING'),
  decidedAt: isoDate.nullable().default(null),
  /** Vencimiento del enlace (la página lo muestra). */
  expiresAt: isoDate,
});
export type SharedReportView = z.infer<typeof sharedReportViewSchema>;
