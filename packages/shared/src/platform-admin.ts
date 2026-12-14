import { z } from 'zod';
import { emailSchema, localeSchema, personNameSchema, roleSchema } from './auth.js';
import { interviewStatusSchema } from './hiring.js';
import { pageQueryFields, pageSchema } from './pagination.js';

/**
 * Contrato de F8 · Panel de super admin de la plataforma (`/admin` en la web, `/v1/admin/*` en la
 * API). Ver docs/plan.md F8 y "Cuotas y costos".
 *
 * Quién entra: un usuario con `User.isPlatformAdmin = true`. La bandera SOLO la asigna el script
 * `pnpm --filter @hiremind/api admin:grant <email>` (y `admin:revoke`); ningún endpoint la escribe.
 * La API la vuelve a leer de la base en cada petición (no confía en el JWT). La sesión expone
 * `user.isPlatformAdmin` (ver auth.ts) solo para que la web muestre la entrada a /admin.
 *
 * Qué ve: metadatos de empresa y agregados (conteos, consumo y latencias de IA, minutos de voz) y,
 * en Personas, las cuentas con acceso (nombre, correo, membresías, métodos de acceso y última
 * actividad; nunca el hash de la contraseña ni tokens). NUNCA datos de candidatos (nombres,
 * correos, CV, transcripciones, grabaciones, informes). Sin suplantación de usuarios.
 *
 * Cómo lee: con un rol de base de datos propio (`hiremind_platform`) con políticas RLS explícitas
 * y mínimas (SELECT de las columnas agregables, UPDATE solo de suspensión y cuotas, INSERT en
 * AuditLog). Sin `PLATFORM_DATABASE_URL` el módulo queda apagado: todas las rutas responden 404.
 *
 * Rutas (cookie hm_at + isPlatformAdmin; cualquier otro usuario recibe 404 not_found, para no
 * revelar que el panel existe; rate limit `platformAdmin` por usuario):
 * - GET   /v1/admin/overview                                  -> 200 platformOverview
 * - GET   /v1/admin/orgs?q&status&includeDemo&sort&order&page&pageSize
 *                                                             -> 200 platformOrgList
 * - GET   /v1/admin/ai-spend?groupBy&month&orgId&page&pageSize -> 200 platformAiSpend | 400
 *        Gasto de IA del mes por tarea, empresa, vacante o entrevista (sin datos de candidatos).
 * - GET   /v1/admin/orgs/:orgId                               -> 200 platformOrgDetail | 404
 * - GET   /v1/admin/orgs/:orgId/activity?cursor&limit         -> 200 platformOrgActivityList | 404
 *        Actividad de la empresa (AuditLog) paginada por cursor, la más nueva primero.
 * - PATCH /v1/admin/orgs/:orgId/quotas   body platformQuotaUpdateRequest -> 200 platformOrgDetail
 * - POST  /v1/admin/orgs/:orgId/suspend  body platformSuspendRequest     -> 200 platformOrgDetail
 *        409 conflict si ya está suspendida o si el admin es miembro de esa empresa (anti autobloqueo).
 * - POST  /v1/admin/orgs/:orgId/unsuspend body platformSuspendRequest    -> 200 platformOrgDetail
 *        409 conflict si no está suspendida.
 * - POST  /v1/admin/orgs                body platformCreateOrgRequest     -> 201 platformOrgDetail
 *        Crea la empresa (sin miembros) e invita a su OWNER con el flujo de invitaciones de
 *        siempre (token de un solo uso, vence en 7 días, correo). Nunca crea contraseña ni sesión.
 * - POST  /v1/admin/orgs/:orgId/invitations body platformInviteRequest   -> 201 platformOrgDetail
 *        403 demo_feature_disabled en una empresa demo; 409 si ya es miembro o está suspendida.
 * - GET   /v1/admin/audit?orgId&userId&action&page&pageSize   -> 200 platformAuditList
 * - GET   /v1/admin/users?q&status&platformAdmin&includeDemo&sort&order&page&pageSize
 *                                                             -> 200 platformUserList
 * - GET   /v1/admin/users/:userId                             -> 200 platformUserDetail | 404
 * - POST  /v1/admin/users/:userId/suspend    body platformUserSuspendRequest -> 200 platformUserDetail
 *        409 conflict si ya está suspendida, si es la propia cuenta o si es otro admin.
 * - POST  /v1/admin/users/:userId/reactivate body platformUserSuspendRequest -> 200 platformUserDetail
 *        409 conflict si no está suspendida.
 *
 * Toda escritura (cuotas, suspender, reactivar) exige motivo y queda en AuditLog de la empresa con
 * el admin como actor (`platform.org.*`). Las alertas de gasto (80 % y 100 %) también quedan ahí
 * (`org.ai_budget.*`, actor null = sistema).
 *
 * Empresa suspendida: sus miembros reciben 403 `org_suspended` en toda ruta de empresa
 * (`/v1/orgs/:orgId/*`); `GET /v1/auth/me` sigue respondiendo con `organization.status =
 * 'SUSPENDED'` para que la web muestre el estado. Los links de candidatos muestran un estado
 * neutro de "no disponible" (404 not_found, sin decir por qué) y los jobs programados la saltan.
 */

const count = z.number().int().nonnegative();
const isoDate = z.iso.datetime();
const usd = z.number().nonnegative();
const latencyMs = z.number().int().nonnegative().nullable();

export const orgStatusSchema = z.enum(['ACTIVE', 'SUSPENDED']);
export type OrgStatus = z.infer<typeof orgStatusSchema>;

// ---------- Cuotas y tope de gasto ----------

/** Límites de cuota que acepta el panel (valores de la empresa; null = valor por defecto). */
export const ORG_INTERVIEWS_PER_DAY_MAX = 1000;
export const ORG_AI_MONTHLY_BUDGET_MAX_USD = 1000;
/** Al 80 % del tope llega la alerta (una vez por mes); al 100 % se corta la IA de la empresa. */
export const ORG_AI_BUDGET_WARNING_RATIO = 0.8;

export const budgetStateSchema = z.enum(['OK', 'WARNING', 'EXCEEDED']);
export type BudgetState = z.infer<typeof budgetStateSchema>;

export const budgetStatusSchema = z.object({
  capUsd: usd,
  spentUsd: usd,
  /** spent / cap (0 si el tope es 0 y no hay gasto; >= 1 = cortado). */
  ratio: z.number().nonnegative(),
  state: budgetStateSchema,
});
export type BudgetStatus = z.infer<typeof budgetStatusSchema>;

/**
 * Estado del tope mensual: OK por debajo del 80 %, WARNING desde el 80 %, EXCEEDED desde el 100 %.
 * Un tope de 0 significa "sin IA de pago": cualquier gasto (o el primer intento) está EXCEEDED.
 */
export function computeBudgetStatus(spentUsd: number, capUsd: number): BudgetStatus {
  const spent = Number.isFinite(spentUsd) && spentUsd > 0 ? spentUsd : 0;
  const cap = Number.isFinite(capUsd) && capUsd > 0 ? capUsd : 0;
  if (cap === 0) {
    return { capUsd: 0, spentUsd: round6(spent), ratio: spent > 0 ? 1 : 0, state: 'EXCEEDED' };
  }
  const ratio = spent / cap;
  const state: BudgetState =
    ratio >= 1 ? 'EXCEEDED' : ratio >= ORG_AI_BUDGET_WARNING_RATIO ? 'WARNING' : 'OK';
  return { capUsd: round6(cap), spentUsd: round6(spent), ratio: round6(ratio), state };
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export const orgQuotaSettingsSchema = z.object({
  /** Entrevistas nuevas por día UTC (invitar). null = valor de la plataforma. */
  interviewsPerDay: z.number().int().min(0).max(ORG_INTERVIEWS_PER_DAY_MAX).nullable(),
  /** Tope mensual de gasto de IA en USD (AiCall.costUsd). null = valor de la plataforma. */
  monthlyAiBudgetUsd: z.number().min(0).max(ORG_AI_MONTHLY_BUDGET_MAX_USD).nullable(),
});
export type OrgQuotaSettings = z.infer<typeof orgQuotaSettingsSchema>;

export const orgQuotasSchema = z.object({
  /** Lo guardado en la empresa (null = por defecto). */
  configured: orgQuotaSettingsSchema,
  /** Lo que se aplica de verdad (configurado o el valor por defecto de la plataforma). */
  effective: z.object({
    interviewsPerDay: count,
    monthlyAiBudgetUsd: usd,
  }),
});
export type OrgQuotas = z.infer<typeof orgQuotasSchema>;

// ---------- Uso ----------

/** Consumo de IA agregado (AiCall) en un periodo. Solo números: nunca prompts ni respuestas. */
export const aiUsageSchema = z.object({
  calls: count,
  failedCalls: count,
  inputTokens: count,
  outputTokens: count,
  costUsd: usd,
  latencyP50Ms: latencyMs,
  latencyP95Ms: latencyMs,
});
export type AiUsage = z.infer<typeof aiUsageSchema>;

/** Voz agregada (VoiceSession terminadas) en un periodo. */
export const voiceUsageSchema = z.object({
  sessions: count,
  minutes: z.number().nonnegative(),
  /** Mediana de los p50/p95 de cada sesión. */
  latencyP50Ms: latencyMs,
  latencyP95Ms: latencyMs,
});
export type VoiceUsage = z.infer<typeof voiceUsageSchema>;

export const platformOrgListItemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  status: orgStatusSchema,
  suspendedAt: isoDate.nullable(),
  isDemo: z.boolean(),
  demoExpiresAt: isoDate.nullable(),
  createdAt: isoDate,
  members: count,
  jobs: count,
  /** Todas las entrevistas de la empresa. */
  interviews: count,
  /** Entrevistas creadas hoy (día UTC), para comparar con la cuota diaria. */
  interviewsToday: count,
  /** Mes calendario UTC en curso. */
  aiThisMonth: aiUsageSchema,
  budget: budgetStatusSchema,
  quotas: orgQuotasSchema,
});
export type PlatformOrgListItem = z.infer<typeof platformOrgListItemSchema>;

export const PLATFORM_PAGE_SIZE_MAX = 50;
export const PLATFORM_SEARCH_MAX = 100;

const booleanQuery = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

export const platformOrgSortSchema = z.enum(['createdAt', 'name', 'aiCost', 'interviews']);
export type PlatformOrgSort = z.infer<typeof platformOrgSortSchema>;

export const platformOrgListQuerySchema = z.strictObject({
  q: z.string().trim().max(PLATFORM_SEARCH_MAX).optional(),
  status: orgStatusSchema.optional(),
  /** Por defecto las empresas demo efímeras no aparecen. */
  includeDemo: booleanQuery,
  sort: platformOrgSortSchema.default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PLATFORM_PAGE_SIZE_MAX).default(20),
});
export type PlatformOrgListQuery = z.infer<typeof platformOrgListQuerySchema>;

const pagination = {
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(PLATFORM_PAGE_SIZE_MAX),
  total: count,
};

export const platformOrgListSchema = z.object({
  items: z.array(platformOrgListItemSchema),
  ...pagination,
});
export type PlatformOrgList = z.infer<typeof platformOrgListSchema>;

// ---------- Gasto de IA ----------

/** Cómo se agrupa el gasto de IA del mes. */
export const platformAiSpendGroupBySchema = z.enum(['task', 'org', 'job', 'interview']);
export type PlatformAiSpendGroupBy = z.infer<typeof platformAiSpendGroupBySchema>;

/** Meses consultables hacia atrás (el actual cuenta como uno). */
export const PLATFORM_AI_SPEND_MONTHS = 12;

const aiSpendMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const platformAiSpendQuerySchema = z.strictObject({
  groupBy: platformAiSpendGroupBySchema.default('task'),
  /** YYYY-MM (UTC). Sin valor: el mes en curso. La API rechaza meses fuera de la ventana. */
  month: aiSpendMonthSchema.optional(),
  orgId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PLATFORM_PAGE_SIZE_MAX).default(20),
});
export type PlatformAiSpendQuery = z.infer<typeof platformAiSpendQuerySchema>;

/** Lo mismo para el OWNER de una empresa: solo la suya, así que no se agrupa ni filtra por empresa. */
export const orgAiSpendGroupBySchema = z.enum(['task', 'job', 'interview']);
export type OrgAiSpendGroupBy = z.infer<typeof orgAiSpendGroupBySchema>;
export const orgAiSpendQuerySchema = platformAiSpendQuerySchema
  .omit({ orgId: true })
  .extend({ groupBy: orgAiSpendGroupBySchema.default('task') });
export type OrgAiSpendQuery = z.infer<typeof orgAiSpendQuerySchema>;

/** Clave YYYY-MM (UTC) de una fecha. */
export function aiSpendMonthKey(date: Date): string {
  return `${String(date.getUTCFullYear())}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Los meses consultables, del más reciente al más antiguo. */
export function aiSpendMonths(now: Date): string[] {
  return Array.from({ length: PLATFORM_AI_SPEND_MONTHS }, (_, i) =>
    aiSpendMonthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))),
  );
}

export const platformAiSpendTotalsSchema = z.object({
  calls: count,
  failedCalls: count,
  inputTokens: count,
  outputTokens: count,
  costUsd: usd,
  /** Entrevistas distintas con gasto atribuido en el período. */
  interviewsWithSpend: count,
  /** Costo atribuido a entrevistas / entrevistas con gasto. Nulo si no hay ninguna. */
  avgCostPerInterviewUsd: usd.nullable(),
});
export type PlatformAiSpendTotals = z.infer<typeof platformAiSpendTotalsSchema>;

/**
 * Fila de gasto. Nunca lleva datos de candidatos: la entrevista se muestra por su id corto, el
 * título de la vacante, la empresa y el estado.
 */
export const platformAiSpendItemSchema = z.object({
  /** task: la clave de la tarea; org/job/interview: el id. Nulo en la fila "sin atribuir". */
  key: z.string().max(120).nullable(),
  /** task: nulo (la web lo traduce); org: nombre; job: título; interview: id corto. */
  label: z.string().max(200).nullable(),
  /** job: empresa; interview: título de la vacante. */
  secondaryLabel: z.string().max(200).nullable(),
  orgId: z.uuid().nullable(),
  orgName: z.string().max(200).nullable(),
  status: interviewStatusSchema.nullable().default(null),
  /** Gasto sin vacante/entrevista/empresa (la etiqueta la pone la web). */
  unattributed: z.boolean().default(false),
  /** La vacante o entrevista ya no existe (el gasto se conserva). */
  deleted: z.boolean().default(false),
  calls: count,
  failedCalls: count,
  inputTokens: count,
  outputTokens: count,
  costUsd: usd,
  /** Fracción del costo total del filtro (0 a 1). */
  share: z.number().min(0).max(1),
});
export type PlatformAiSpendItem = z.infer<typeof platformAiSpendItemSchema>;

export const platformAiSpendSchema = z.object({
  groupBy: platformAiSpendGroupBySchema,
  /** YYYY-MM (UTC) del período devuelto. */
  period: aiSpendMonthSchema,
  totals: platformAiSpendTotalsSchema,
  items: z.array(platformAiSpendItemSchema),
  ...pagination,
});
export type PlatformAiSpend = z.infer<typeof platformAiSpendSchema>;

// ---------- Bitácora ----------

/** Acciones que lista el panel (bitácora de la plataforma). */
export const platformAuditActionSchema = z.enum([
  'platform.org.suspended',
  'platform.org.unsuspended',
  'platform.org.quotas_updated',
  'platform.user.suspended',
  'platform.user.reactivated',
  'platform.org.created',
  'platform.invitation.created',
  'org.ai_budget.warning',
  'org.ai_budget.exceeded',
  'org.interview_quota.exceeded',
]);
export type PlatformAuditAction = z.infer<typeof platformAuditActionSchema>;

export const platformAuditEntrySchema = z.object({
  id: z.uuid(),
  createdAt: isoDate,
  action: platformAuditActionSchema,
  /** Empresa afectada; null en las acciones sobre una cuenta (Personas). */
  organization: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Cuenta afectada (suspender / reactivar); null en las acciones sobre una empresa. */
  targetUser: z.object({ id: z.uuid(), name: z.string(), email: z.string() }).nullable(),
  /** Admin de la plataforma que hizo el cambio; null = el sistema (alertas automáticas). */
  actor: z.object({ id: z.uuid(), name: z.string(), email: z.string() }).nullable(),
  reason: z.string().nullable(),
  /** Solo campos de estado y cuotas (nunca datos de candidatos). */
  before: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable(),
  after: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable(),
});
export type PlatformAuditEntry = z.infer<typeof platformAuditEntrySchema>;

export const platformAuditQuerySchema = z.strictObject({
  orgId: z.uuid().optional(),
  userId: z.uuid().optional(),
  action: platformAuditActionSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PLATFORM_PAGE_SIZE_MAX).default(20),
});
export type PlatformAuditQuery = z.infer<typeof platformAuditQuerySchema>;

export const platformAuditListSchema = z.object({
  items: z.array(platformAuditEntrySchema),
  ...pagination,
});
export type PlatformAuditList = z.infer<typeof platformAuditListSchema>;

/**
 * Actividad de la propia empresa vista desde el panel: solo la acción, el tipo de objeto y la
 * hora; nunca el antes/después ni quién (salvo que sea un admin de la plataforma).
 */
export const platformOrgActivitySchema = z.object({
  id: z.uuid(),
  createdAt: isoDate,
  action: z.string().max(120),
  targetType: z.string().max(60).nullable(),
  actorKind: z.enum(['member', 'platform_admin', 'system']),
});
export type PlatformOrgActivity = z.infer<typeof platformOrgActivitySchema>;
export const platformOrgActivityListSchema = pageSchema(platformOrgActivitySchema);
export type PlatformOrgActivityList = z.infer<typeof platformOrgActivityListSchema>;
export const platformOrgActivityQuerySchema = z.strictObject({ ...pageQueryFields });
export type PlatformOrgActivityQuery = z.infer<typeof platformOrgActivityQuerySchema>;

// ---------- Detalle de empresa ----------

export const aiUsageByModelSchema = aiUsageSchema.extend({
  provider: z.string().max(40),
  model: z.string().max(120),
});
export type AiUsageByModel = z.infer<typeof aiUsageByModelSchema>;

export const aiUsageByTaskSchema = z.object({
  task: z.string().max(60),
  calls: count,
  costUsd: usd,
});
export type AiUsageByTask = z.infer<typeof aiUsageByTaskSchema>;

export const PLATFORM_RECENT_ACTIVITY_MAX = 20;
export const PLATFORM_PENDING_INVITATIONS_MAX = 50;

export const platformInvitationSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  role: roleSchema,
  createdAt: isoDate,
  expiresAt: isoDate,
  /** EXPIRED = venció sin aceptarse (se puede reenviar). */
  status: z.enum(['PENDING', 'EXPIRED']),
});
export type PlatformInvitation = z.infer<typeof platformInvitationSchema>;

export const platformOrgDetailSchema = z.object({
  organization: platformOrgListItemSchema,
  /** Mes en curso, por proveedor y modelo (con latencias). */
  aiByModel: z.array(aiUsageByModelSchema),
  aiByTask: z.array(aiUsageByTaskSchema),
  voiceThisMonth: voiceUsageSchema,
  interviewsByStatus: z.partialRecord(interviewStatusSchema, count),
  /** Últimas acciones de la plataforma sobre esta empresa (suspensiones, cuotas, alertas). */
  platformAudit: z.array(platformAuditEntrySchema).max(PLATFORM_RECENT_ACTIVITY_MAX),
  /**
   * Actividad reciente de la empresa, sin detalles ni identidades. Obsoleto: la web pagina con
   * GET /v1/admin/orgs/:orgId/activity; se conserva para clientes anteriores durante el despliegue.
   */
  recentActivity: z.array(platformOrgActivitySchema).max(PLATFORM_RECENT_ACTIVITY_MAX),
  /** Invitaciones sin aceptar (vigentes o vencidas), las más nuevas primero. Nunca el token. */
  pendingInvitations: z.array(platformInvitationSchema).max(PLATFORM_PENDING_INVITATIONS_MAX),
});
export type PlatformOrgDetail = z.infer<typeof platformOrgDetailSchema>;

// ---------- Escrituras ----------

const reason = z.string().trim().min(10).max(500);

/** Al menos una cuota; null vuelve al valor de la plataforma. El motivo queda en AuditLog. */
export const platformQuotaUpdateRequestSchema = z
  .strictObject({
    interviewsPerDay: orgQuotaSettingsSchema.shape.interviewsPerDay.optional(),
    monthlyAiBudgetUsd: z
      .number()
      .min(0)
      .max(ORG_AI_MONTHLY_BUDGET_MAX_USD)
      // Centavos: evita topes con decimales absurdos.
      .refine((value) => Math.round(value * 100) === value * 100, 'must have at most 2 decimals')
      .nullable()
      .optional(),
    reason,
  })
  .refine(
    (body) => body.interviewsPerDay !== undefined || body.monthlyAiBudgetUsd !== undefined,
    'at least one quota is required',
  );
export type PlatformQuotaUpdateRequest = z.infer<typeof platformQuotaUpdateRequestSchema>;

export const platformSuspendRequestSchema = z.strictObject({ reason });
export type PlatformSuspendRequest = z.infer<typeof platformSuspendRequestSchema>;

// ---------- Resumen de la plataforma ----------

export const aiCostByDaySchema = z.object({
  /** YYYY-MM-DD (UTC). */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  provider: z.string().max(40),
  calls: count,
  costUsd: usd,
});
export type AiCostByDay = z.infer<typeof aiCostByDaySchema>;

export const aiCostByProviderSchema = aiUsageSchema.extend({ provider: z.string().max(40) });
export type AiCostByProvider = z.infer<typeof aiCostByProviderSchema>;

export const PLATFORM_COST_DAYS = 30;

export const platformOverviewSchema = z.object({
  generatedAt: isoDate,
  totals: z.object({
    organizations: count,
    activeOrganizations: count,
    suspendedOrganizations: count,
    /** Empresas demo efímeras vivas (no cuentan en los demás totales). */
    demoOrganizations: count,
    users: count,
    jobs: count,
    interviews: count,
    interviewsToday: count,
  }),
  aiThisMonth: aiUsageSchema,
  /** Tope global de la app (AI_MONTHLY_BUDGET_USD) contra el gasto de todas las empresas. */
  platformBudget: budgetStatusSchema,
  aiCostByProvider: z.array(aiCostByProviderSchema),
  /** Últimos PLATFORM_COST_DAYS días, por día y proveedor (días sin llamadas no aparecen). */
  aiCostByDay: z.array(aiCostByDaySchema),
  voiceThisMonth: voiceUsageSchema,
  /** Empresas por encima del 80 % de su tope este mes (para revisar primero). */
  orgsOverBudgetWarning: count,
});
export type PlatformOverview = z.infer<typeof platformOverviewSchema>;

// ---------- Personas (cuentas con acceso) ----------

export const userStatusSchema = z.enum(['ACTIVE', 'SUSPENDED']);
export type UserStatus = z.infer<typeof userStatusSchema>;

export const oauthProviderSchema = z.enum(['GOOGLE']);
export type OAuthProvider = z.infer<typeof oauthProviderSchema>;

/** Membresías que se listan por cuenta (las más antiguas primero). */
export const PLATFORM_USER_MEMBERSHIPS_MAX = 50;

export const platformUserMembershipSchema = z.object({
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    isDemo: z.boolean(),
    status: orgStatusSchema,
  }),
  role: roleSchema,
  createdAt: isoDate,
});
export type PlatformUserMembership = z.infer<typeof platformUserMembershipSchema>;

export const platformUserListItemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  createdAt: isoDate,
  /** Último inicio o renovación de sesión (RefreshToken más reciente); null = nunca. */
  lastActiveAt: isoDate.nullable(),
  /** Sesiones sin revocar ni vencer. */
  activeSessions: count,
  /** Cómo puede entrar: contraseña propia y proveedores vinculados (nunca el hash ni el `sub`). */
  authMethods: z.object({
    password: z.boolean(),
    providers: z.array(oauthProviderSchema),
  }),
  memberships: z.array(platformUserMembershipSchema).max(PLATFORM_USER_MEMBERSHIPS_MAX),
  isPlatformAdmin: z.boolean(),
  status: userStatusSchema,
  suspendedAt: isoDate.nullable(),
});
export type PlatformUserListItem = z.infer<typeof platformUserListItemSchema>;

export const platformUserSortSchema = z.enum(['createdAt', 'name', 'lastActiveAt']);
export type PlatformUserSort = z.infer<typeof platformUserSortSchema>;

export const platformUserListQuerySchema = z.strictObject({
  /** Nombre o correo (texto literal). */
  q: z.string().trim().max(PLATFORM_SEARCH_MAX).optional(),
  status: userStatusSchema.optional(),
  /** true = solo admins de la plataforma; false = sin admins. */
  platformAdmin: booleanQuery,
  /** Por defecto no aparecen las cuentas que solo pertenecen a empresas demo efímeras. */
  includeDemo: booleanQuery,
  sort: platformUserSortSchema.default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PLATFORM_PAGE_SIZE_MAX).default(20),
});
export type PlatformUserListQuery = z.infer<typeof platformUserListQuerySchema>;

export const platformUserListSchema = z.object({
  items: z.array(platformUserListItemSchema),
  ...pagination,
  /** Totales del encabezado (respetan includeDemo, no la búsqueda ni los demás filtros). */
  counts: z.object({
    total: count,
    active: count,
    suspended: count,
    platformAdmins: count,
  }),
});
export type PlatformUserList = z.infer<typeof platformUserListSchema>;

export const platformUserDetailSchema = z.object({
  user: platformUserListItemSchema.extend({
    /** Motivo de la suspensión vigente (null si está activa). */
    suspendedReason: z.string().nullable(),
  }),
  /** Últimas acciones de la plataforma sobre esta cuenta. */
  platformAudit: z.array(platformAuditEntrySchema).max(PLATFORM_RECENT_ACTIVITY_MAX),
});
export type PlatformUserDetail = z.infer<typeof platformUserDetailSchema>;

export const PLATFORM_USER_REASON_MIN = 10;
export const PLATFORM_USER_REASON_MAX = 300;

/**
 * Motivo corto, en lista blanca: letras, números, espacios y puntuación común (sin caracteres de
 * control ni marcado). Queda en la bitácora de la plataforma.
 */
export const platformUserSuspendRequestSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(PLATFORM_USER_REASON_MIN)
    .max(PLATFORM_USER_REASON_MAX)
    .regex(
      /^[\p{L}\p{N}\p{Zs}.,;:!?¿¡'"()\-_/#@&%+*=\n]+$/u,
      'contains characters that are not allowed',
    ),
});
export type PlatformUserSuspendRequest = z.infer<typeof platformUserSuspendRequestSchema>;

// ---------- Alta de empresas e invitaciones desde el panel ----------

/** Nombre de empresa (mismo rango que el registro). */
export const platformOrgNameSchema = z.string().trim().min(2).max(100);

/**
 * Persona a invitar: nombre (solo para el saludo del correo y la bitácora), correo y el idioma del
 * correo. La cuenta la crea la persona al aceptar (con contraseña o con Google).
 */
const invitee = {
  name: personNameSchema,
  email: emailSchema,
  locale: localeSchema.default('es'),
};

export const platformCreateOrgRequestSchema = z.strictObject({
  organizationName: platformOrgNameSchema,
  owner: z.strictObject(invitee),
});
export type PlatformCreateOrgRequest = z.input<typeof platformCreateOrgRequestSchema>;
export type PlatformCreateOrg = z.output<typeof platformCreateOrgRequestSchema>;

/** `name` es opcional para reenviar una invitación pendiente (el panel no guarda el nombre). */
export const platformInviteRequestSchema = z.strictObject({
  ...invitee,
  name: personNameSchema.optional(),
  role: roleSchema,
});
export type PlatformInviteRequest = z.input<typeof platformInviteRequestSchema>;
export type PlatformInvite = z.output<typeof platformInviteRequestSchema>;
