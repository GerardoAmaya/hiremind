import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  computeBudgetStatus,
  encodePageCursor,
  interviewStatusSchema,
  platformAuditActionSchema,
  PLATFORM_COST_DAYS,
  PLATFORM_PENDING_INVITATIONS_MAX,
  PLATFORM_RECENT_ACTIVITY_MAX,
  roleSchema,
  type AiUsage,
  type ApiEnv,
  type PlatformAiSpend,
  type PlatformAiSpendQuery,
  type PlatformAuditEntry,
  type PlatformAuditList,
  type PlatformAuditQuery,
  type PlatformOrgActivity,
  type PlatformOrgActivityList,
  type PlatformOrgActivityQuery,
  type PlatformOrgDetail,
  type PlatformOrgList,
  type PlatformOrgListItem,
  type PlatformOrgListQuery,
  type PlatformOverview,
  type PlatformQuotaUpdateRequest,
  type VoiceUsage,
} from '@hiremind/shared';
import { badRequest, conflict, notFound } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import {
  aiSpendMonthBounds,
  GROUP_SQL,
  toSpendItem,
  type SpendAggRow,
  type SpendLookups,
} from './ai-spend.helpers.js';
import { startOfUtcDay, startOfUtcMonth } from './org-policy.service.js';
import { PlatformDbService } from './platform-db.service.js';

/*
 * F8 · Panel de super admin. Todo pasa por el cliente del rol `hiremind_platform` (privilegios por
 * columna + RLS explícita): las consultas solo nombran columnas agregables y la base rechazaría
 * cualquier otra. Agregados con $queryRaw de plantilla (parametrizado); el orden dinámico sale de
 * una lista blanca de fragmentos fijos.
 */

type Db = Pick<PrismaClient, '$queryRaw' | '$executeRaw'>;

interface ActivityRow {
  id: string;
  createdAt: Date;
  action: string;
  targetType: string | null;
  actorId: string | null;
}

/** Fila de AuditLog sin detalles ni identidades: solo qué, sobre qué tipo y qué clase de actor. */
function toOrgActivity(a: ActivityRow): PlatformOrgActivity {
  return {
    id: a.id,
    createdAt: a.createdAt.toISOString(),
    action: a.action.slice(0, 120),
    targetType: a.targetType?.slice(0, 60) ?? null,
    actorKind:
      a.actorId === null
        ? 'system'
        : a.action.startsWith('platform.')
          ? 'platform_admin'
          : 'member',
  };
}

interface AiRow {
  calls: number;
  failed: number;
  input: number;
  output: number;
  cost: number;
  p50: number | null;
  p95: number | null;
}

interface OrgRow extends AiRow {
  id: string;
  name: string;
  slug: string;
  suspendedAt: Date | null;
  isDemo: boolean;
  demoExpiresAt: Date | null;
  createdAt: Date;
  interviewsPerDayLimit: number | null;
  budget: number | null;
  members: number;
  jobs: number;
  interviews: number;
  interviewsToday: number;
}

const ORDER_BY: Record<PlatformOrgListQuery['sort'], Record<'asc' | 'desc', Prisma.Sql>> = {
  createdAt: {
    asc: Prisma.sql`ORDER BY o."createdAt" ASC, o."id" ASC`,
    desc: Prisma.sql`ORDER BY o."createdAt" DESC, o."id" DESC`,
  },
  name: {
    asc: Prisma.sql`ORDER BY lower(o."name") ASC, o."id" ASC`,
    desc: Prisma.sql`ORDER BY lower(o."name") DESC, o."id" DESC`,
  },
  aiCost: {
    asc: Prisma.sql`ORDER BY ai.cost ASC, o."id" ASC`,
    desc: Prisma.sql`ORDER BY ai.cost DESC, o."id" DESC`,
  },
  interviews: {
    asc: Prisma.sql`ORDER BY interviews ASC, o."id" ASC`,
    desc: Prisma.sql`ORDER BY interviews DESC, o."id" DESC`,
  },
};

const round = (value: number | null): number | null => (value === null ? null : Math.round(value));

function aiUsage(row: AiRow): AiUsage {
  return {
    calls: row.calls,
    failedCalls: row.failed,
    inputTokens: Math.round(row.input),
    outputTokens: Math.round(row.output),
    costUsd: Math.round(row.cost * 1e6) / 1e6,
    latencyP50Ms: round(row.p50),
    latencyP95Ms: round(row.p95),
  };
}

/** Escape de comodines para ILIKE (la búsqueda es texto literal). */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const JSON_SCALAR = (v: unknown): v is string | number | boolean | null =>
  v === null || ['string', 'number', 'boolean'].includes(typeof v);

function scalarRecord(value: unknown): Record<string, string | number | boolean | null> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(([, v]) => JSON_SCALAR(v)),
  ) as Record<string, string | number | boolean | null>;
}

@Injectable()
export class PlatformAdminService {
  constructor(
    private readonly platform: PlatformDbService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private get db(): PrismaClient {
    return this.platform.client;
  }

  // -------------------------------------------------------------------------------------------
  // Empresas
  // -------------------------------------------------------------------------------------------

  private orgRows(
    db: Db,
    where: Prisma.Sql,
    order: Prisma.Sql,
    limit: number,
    offset: number,
    now: Date,
  ): Promise<OrgRow[]> {
    const day = startOfUtcDay(now);
    const month = startOfUtcMonth(now);
    return db.$queryRaw<OrgRow[]>`
      SELECT o."id"::text AS "id", o."name", o."slug", o."suspendedAt", o."isDemo",
        o."demoExpiresAt", o."createdAt", o."interviewsPerDayLimit",
        o."aiMonthlyBudgetUsd"::float8 AS "budget",
        (SELECT count(*) FROM "Membership" m WHERE m."organizationId" = o."id")::int AS "members",
        (SELECT count(*) FROM "Job" j WHERE j."organizationId" = o."id")::int AS "jobs",
        (SELECT count(*) FROM "Interview" i WHERE i."organizationId" = o."id")::int AS "interviews",
        (SELECT count(*) FROM "Interview" i WHERE i."organizationId" = o."id"
           AND i."createdAt" >= ${day})::int AS "interviewsToday",
        ai.calls, ai.failed, ai.input, ai.output, ai.cost, ai.p50, ai.p95
      FROM "Organization" o
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS calls,
          (count(*) FILTER (WHERE NOT a."success"))::int AS failed,
          coalesce(sum(a."inputTokens"), 0)::float8 AS input,
          coalesce(sum(a."outputTokens"), 0)::float8 AS output,
          coalesce(sum(a."costUsd"), 0)::float8 AS cost,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY a."latencyMs") AS p50,
          percentile_cont(0.95) WITHIN GROUP (ORDER BY a."latencyMs") AS p95
        FROM "AiCall" a WHERE a."organizationId" = o."id" AND a."createdAt" >= ${month}
      ) ai ON true
      ${where}
      ${order}
      LIMIT ${limit}::int OFFSET ${offset}::int`;
  }

  private toListItem(row: OrgRow): PlatformOrgListItem {
    const effective = {
      interviewsPerDay: row.interviewsPerDayLimit ?? this.env.ORG_INTERVIEWS_PER_DAY,
      monthlyAiBudgetUsd: row.budget ?? this.env.ORG_AI_MONTHLY_BUDGET_USD,
    };
    const ai = aiUsage(row);
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      status: row.suspendedAt === null ? 'ACTIVE' : 'SUSPENDED',
      suspendedAt: row.suspendedAt?.toISOString() ?? null,
      isDemo: row.isDemo,
      demoExpiresAt: row.demoExpiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      members: row.members,
      jobs: row.jobs,
      interviews: row.interviews,
      interviewsToday: row.interviewsToday,
      aiThisMonth: ai,
      budget: computeBudgetStatus(ai.costUsd, effective.monthlyAiBudgetUsd),
      quotas: {
        configured: { interviewsPerDay: row.interviewsPerDayLimit, monthlyAiBudgetUsd: row.budget },
        effective,
      },
    };
  }

  async listOrgs(query: PlatformOrgListQuery, now = new Date()): Promise<PlatformOrgList> {
    const conditions: Prisma.Sql[] = [];
    if (query.includeDemo !== true) conditions.push(Prisma.sql`NOT o."isDemo"`);
    if (query.status === 'ACTIVE') conditions.push(Prisma.sql`o."suspendedAt" IS NULL`);
    if (query.status === 'SUSPENDED') conditions.push(Prisma.sql`o."suspendedAt" IS NOT NULL`);
    if (query.q !== undefined && query.q.length > 0) {
      const pattern = likePattern(query.q);
      conditions.push(Prisma.sql`(o."name" ILIKE ${pattern} OR o."slug" ILIKE ${pattern})`);
    }
    const where =
      conditions.length === 0
        ? Prisma.empty
        : Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const [totalRow] = await this.db.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM "Organization" o ${where}`;
    const rows = await this.orgRows(
      this.db,
      where,
      ORDER_BY[query.sort][query.order],
      query.pageSize,
      (query.page - 1) * query.pageSize,
      now,
    );
    return {
      items: rows.map((r) => this.toListItem(r)),
      page: query.page,
      pageSize: query.pageSize,
      total: totalRow?.total ?? 0,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Gasto de IA por tarea, empresa, vacante o entrevista
  // -------------------------------------------------------------------------------------------

  /**
   * Gasto de IA de un mes UTC. Igual que el resumen, cuenta TODAS las llamadas (también las de
   * empresas demo y las sin empresa, como la importación de CV de cuentas de candidato). Solo lee
   * ids, título de vacante, estado y nombre de empresa: ningún dato de candidatos.
   */
  async aiSpend(query: PlatformAiSpendQuery, now = new Date()): Promise<PlatformAiSpend> {
    const bounds = aiSpendMonthBounds(query.month, now);
    if (bounds === null) throw badRequest('Month out of range');
    const db = this.db;
    const { key: keySql, join } = GROUP_SQL[query.groupBy];
    const where = Prisma.sql`a."createdAt" >= ${bounds.start} AND a."createdAt" < ${bounds.end}
      ${query.orgId === undefined ? Prisma.empty : Prisma.sql`AND a."organizationId" = ${query.orgId}::uuid`}`;

    const [totalsRow] = await db.$queryRaw<
      {
        calls: number;
        failed: number;
        input: number;
        output: number;
        cost: number;
        interviews: number;
        interviewCost: number;
        groups: number;
      }[]
    >`
      SELECT count(*)::int AS calls, (count(*) FILTER (WHERE NOT a."success"))::int AS failed,
        coalesce(sum(a."inputTokens"), 0)::float8 AS input,
        coalesce(sum(a."outputTokens"), 0)::float8 AS output,
        coalesce(sum(a."costUsd"), 0)::float8 AS cost,
        count(DISTINCT a."interviewId")::int AS interviews,
        coalesce(sum(a."costUsd") FILTER (WHERE a."interviewId" IS NOT NULL), 0)::float8 AS "interviewCost",
        (count(DISTINCT ${keySql}) + (CASE WHEN bool_or(${keySql} IS NULL) THEN 1 ELSE 0 END))::int AS groups
      FROM "AiCall" a ${join} WHERE ${where}`;
    const t = totalsRow ?? {
      calls: 0,
      failed: 0,
      input: 0,
      output: 0,
      cost: 0,
      interviews: 0,
      interviewCost: 0,
      groups: 0,
    };

    const rows = await db.$queryRaw<SpendAggRow[]>`
      SELECT ${keySql} AS "key", count(*)::int AS calls,
        (count(*) FILTER (WHERE NOT a."success"))::int AS failed,
        coalesce(sum(a."inputTokens"), 0)::float8 AS input,
        coalesce(sum(a."outputTokens"), 0)::float8 AS output,
        coalesce(sum(a."costUsd"), 0)::float8 AS cost,
        min(a."organizationId"::text) AS "orgFallback", min(a."jobId"::text) AS "jobFallback"
      FROM "AiCall" a ${join} WHERE ${where}
      GROUP BY 1 ORDER BY cost DESC, "key" ASC NULLS LAST
      LIMIT ${query.pageSize}::int OFFSET ${(query.page - 1) * query.pageSize}::int`;

    const lookups = await this.spendLookups(query.groupBy, rows);
    return {
      groupBy: query.groupBy,
      period: bounds.key,
      totals: {
        calls: t.calls,
        failedCalls: t.failed,
        inputTokens: Math.round(t.input),
        outputTokens: Math.round(t.output),
        costUsd: Math.round(t.cost * 1e6) / 1e6,
        interviewsWithSpend: t.interviews,
        avgCostPerInterviewUsd:
          t.interviews === 0 ? null : Math.round((t.interviewCost / t.interviews) * 1e6) / 1e6,
      },
      items: rows.map((r) => toSpendItem(query.groupBy, r, lookups, t.cost)),
      page: query.page,
      pageSize: query.pageSize,
      total: t.groups,
    };
  }

  /** Nombres de la página (empresa, título de vacante, estado de entrevista) en consultas por lote. */
  private async spendLookups(
    groupBy: PlatformAiSpendQuery['groupBy'],
    rows: SpendAggRow[],
  ): Promise<SpendLookups> {
    const orgIds = new Set<string>();
    const jobIds = new Set<string>();
    const interviewIds: string[] = [];
    for (const r of rows) {
      if (r.orgFallback !== null) orgIds.add(r.orgFallback);
      if (r.jobFallback !== null) jobIds.add(r.jobFallback);
      if (r.key === null) continue;
      if (groupBy === 'org') orgIds.add(r.key);
      if (groupBy === 'job') jobIds.add(r.key);
      if (groupBy === 'interview') interviewIds.push(r.key);
    }
    const db = this.db;
    const interviews: SpendLookups['interviews'] = new Map();
    if (interviewIds.length > 0) {
      const found = await db.$queryRaw<{ id: string; status: string; jobId: string }[]>`
        SELECT i."id"::text AS id, i."status"::text AS status, i."jobId"::text AS "jobId"
        FROM "Interview" i WHERE i."id" = ANY(${interviewIds}::uuid[])`;
      for (const i of found) {
        const status = interviewStatusSchema.safeParse(i.status);
        if (!status.success) continue;
        interviews.set(i.id, { status: status.data, jobId: i.jobId });
        jobIds.add(i.jobId);
      }
    }
    const jobs = new Map<string, { title: string; orgId: string }>();
    if (jobIds.size > 0) {
      const found = await db.$queryRaw<{ id: string; title: string; orgId: string }[]>`
        SELECT j."id"::text AS id, j."title", j."organizationId"::text AS "orgId"
        FROM "Job" j WHERE j."id" = ANY(${[...jobIds]}::uuid[])`;
      for (const j of found) {
        jobs.set(j.id, { title: j.title.slice(0, 200), orgId: j.orgId });
        orgIds.add(j.orgId);
      }
    }
    const orgs = new Map<string, string>();
    if (orgIds.size > 0) {
      const found = await db.$queryRaw<{ id: string; name: string }[]>`
        SELECT o."id"::text AS id, o."name" FROM "Organization" o
        WHERE o."id" = ANY(${[...orgIds]}::uuid[])`;
      for (const o of found) orgs.set(o.id, o.name.slice(0, 200));
    }
    return { orgs, jobs, interviews };
  }

  async orgDetail(orgId: string, now = new Date()): Promise<PlatformOrgDetail> {
    const db = this.db;
    const [row] = await this.orgRows(
      db,
      Prisma.sql`WHERE o."id" = ${orgId}::uuid`,
      Prisma.empty,
      1,
      0,
      now,
    );
    if (row === undefined) throw notFound();
    const month = startOfUtcMonth(now);

    const byModel = await db.$queryRaw<(AiRow & { provider: string; model: string })[]>`
      SELECT a."provider", a."model", count(*)::int AS calls,
        (count(*) FILTER (WHERE NOT a."success"))::int AS failed,
        coalesce(sum(a."inputTokens"), 0)::float8 AS input,
        coalesce(sum(a."outputTokens"), 0)::float8 AS output,
        coalesce(sum(a."costUsd"), 0)::float8 AS cost,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY a."latencyMs") AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY a."latencyMs") AS p95
      FROM "AiCall" a WHERE a."organizationId" = ${orgId}::uuid AND a."createdAt" >= ${month}
      GROUP BY a."provider", a."model" ORDER BY cost DESC, a."provider", a."model" LIMIT 50`;
    const byTask = await db.$queryRaw<{ task: string; calls: number; cost: number }[]>`
      SELECT a."task", count(*)::int AS calls, coalesce(sum(a."costUsd"), 0)::float8 AS cost
      FROM "AiCall" a WHERE a."organizationId" = ${orgId}::uuid AND a."createdAt" >= ${month}
      GROUP BY a."task" ORDER BY cost DESC, a."task" LIMIT 50`;
    const byStatus = await db.$queryRaw<{ status: string; n: number }[]>`
      SELECT i."status"::text AS status, count(*)::int AS n FROM "Interview" i
      WHERE i."organizationId" = ${orgId}::uuid GROUP BY i."status"`;
    const activity = await db.$queryRaw<ActivityRow[]>`
      SELECT l."id"::text AS id, l."createdAt", l."action", l."targetType", l."actorId"::text AS "actorId"
      FROM "AuditLog" l WHERE l."organizationId" = ${orgId}::uuid
      ORDER BY l."createdAt" DESC, l."id" DESC LIMIT ${PLATFORM_RECENT_ACTIVITY_MAX}::int`;

    const invitations = await db.$queryRaw<
      { id: string; email: string; role: string; createdAt: Date; expiresAt: Date }[]
    >`
      SELECT i."id"::text AS id, i."email", i."role"::text AS role, i."createdAt", i."expiresAt"
      FROM "Invitation" i
      WHERE i."organizationId" = ${orgId}::uuid AND i."acceptedAt" IS NULL
      ORDER BY i."createdAt" DESC LIMIT ${PLATFORM_PENDING_INVITATIONS_MAX}::int`;

    const interviewsByStatus: PlatformOrgDetail['interviewsByStatus'] = {};
    for (const s of byStatus) {
      const parsed = interviewStatusSchema.safeParse(s.status);
      if (parsed.success) interviewsByStatus[parsed.data] = s.n;
    }
    const recentActivity = activity.map(toOrgActivity);

    return {
      organization: this.toListItem(row),
      aiByModel: byModel.map((m) => ({
        ...aiUsage(m),
        provider: m.provider.slice(0, 40),
        model: m.model.slice(0, 120),
      })),
      aiByTask: byTask.map((t) => ({
        task: t.task.slice(0, 60),
        calls: t.calls,
        costUsd: Math.round(t.cost * 1e6) / 1e6,
      })),
      voiceThisMonth: await this.voiceUsage(db, month, orgId),
      interviewsByStatus,
      platformAudit: (
        await this.auditEntries(db, { orgId, page: 1, pageSize: PLATFORM_RECENT_ACTIVITY_MAX })
      ).items,
      recentActivity,
      pendingInvitations: invitations.flatMap((i) => {
        const role = roleSchema.safeParse(i.role);
        if (!role.success) return [];
        return [
          {
            id: i.id,
            email: i.email,
            role: role.data,
            createdAt: i.createdAt.toISOString(),
            expiresAt: i.expiresAt.toISOString(),
            status: i.expiresAt <= now ? ('EXPIRED' as const) : ('PENDING' as const),
          },
        ];
      }),
    };
  }

  private async voiceUsage(db: Db, since: Date, orgId: string | null): Promise<VoiceUsage> {
    const filter =
      orgId === null ? Prisma.empty : Prisma.sql`AND v."organizationId" = ${orgId}::uuid`;
    const [row] = await db.$queryRaw<
      { sessions: number; ms: number; p50: number | null; p95: number | null }[]
    >`
      SELECT count(*)::int AS sessions, coalesce(sum(v."durationMs"), 0)::float8 AS ms,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY v."latencyP50Ms") AS p50,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY v."latencyP95Ms") AS p95
      FROM "VoiceSession" v
      WHERE v."status" = 'ENDED' AND v."endedAt" >= ${since} ${filter}`;
    return {
      sessions: row?.sessions ?? 0,
      minutes: Math.round(((row?.ms ?? 0) / 60_000) * 10) / 10,
      latencyP50Ms: round(row?.p50 ?? null),
      latencyP95Ms: round(row?.p95 ?? null),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Bitácora
  // -------------------------------------------------------------------------------------------

  /**
   * Actividad de la empresa (AuditLog) por página: la más nueva primero, cursor (fecha, id) con
   * comparación de fila (usa el índice organizationId, createdAt, id). 404 si la empresa no existe.
   */
  async orgActivity(
    orgId: string,
    query: PlatformOrgActivityQuery,
  ): Promise<PlatformOrgActivityList> {
    const db = this.db;
    const [org] = await db.$queryRaw<{ id: string }[]>`
      SELECT o."id"::text AS id FROM "Organization" o WHERE o."id" = ${orgId}::uuid`;
    if (org === undefined) throw notFound();
    const after =
      query.cursor === undefined
        ? Prisma.empty
        : Prisma.sql`AND (l."createdAt", l."id") < (${query.cursor.at}, ${query.cursor.id}::uuid)`;
    const rows = await db.$queryRaw<ActivityRow[]>`
      SELECT l."id"::text AS id, l."createdAt", l."action", l."targetType", l."actorId"::text AS "actorId"
      FROM "AuditLog" l WHERE l."organizationId" = ${orgId}::uuid ${after}
      ORDER BY l."createdAt" DESC, l."id" DESC LIMIT ${query.limit + 1}::int`;
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items: items.map(toOrgActivity),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? encodePageCursor({ at: last.createdAt, id: last.id })
          : null,
    };
  }

  /** Entradas de la bitácora (también las usa Personas para el detalle de una cuenta). */
  async auditEntries(
    db: Db,
    query: Pick<PlatformAuditQuery, 'orgId' | 'userId' | 'action' | 'page' | 'pageSize'>,
  ): Promise<PlatformAuditList> {
    const conditions: Prisma.Sql[] = [];
    if (query.orgId !== undefined)
      conditions.push(Prisma.sql`p."organizationId" = ${query.orgId}::uuid`);
    if (query.userId !== undefined)
      conditions.push(Prisma.sql`p."targetUserId" = ${query.userId}::uuid`);
    if (query.action !== undefined) conditions.push(Prisma.sql`p."action" = ${query.action}`);
    const where =
      conditions.length === 0
        ? Prisma.empty
        : Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const [totalRow] = await db.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM "PlatformAuditLog" p ${where}`;
    const rows = await db.$queryRaw<
      {
        id: string;
        createdAt: Date;
        action: string;
        reason: string | null;
        before: unknown;
        after: unknown;
        orgId: string | null;
        orgName: string | null;
        targetId: string | null;
        targetName: string | null;
        targetEmail: string | null;
        actorId: string | null;
        actorName: string | null;
        actorEmail: string | null;
      }[]
    >`
      SELECT p."id"::text AS id, p."createdAt", p."action", p."reason", p."before", p."after",
        o."id"::text AS "orgId", o."name" AS "orgName",
        tu."id"::text AS "targetId", tu."name" AS "targetName", tu."email" AS "targetEmail",
        u."id"::text AS "actorId", u."name" AS "actorName", u."email" AS "actorEmail"
      FROM "PlatformAuditLog" p
      LEFT JOIN "Organization" o ON o."id" = p."organizationId"
      LEFT JOIN "User" tu ON tu."id" = p."targetUserId"
      LEFT JOIN "User" u ON u."id" = p."actorId"
      ${where}
      ORDER BY p."createdAt" DESC, p."id" DESC
      LIMIT ${query.pageSize}::int OFFSET ${(query.page - 1) * query.pageSize}::int`;
    const items: PlatformAuditEntry[] = rows.flatMap((r) => {
      const action = platformAuditActionSchema.safeParse(r.action);
      if (!action.success) return [];
      return [
        {
          id: r.id,
          createdAt: r.createdAt.toISOString(),
          action: action.data,
          organization: r.orgId === null ? null : { id: r.orgId, name: r.orgName ?? '' },
          targetUser:
            r.targetId === null
              ? null
              : { id: r.targetId, name: r.targetName ?? '', email: r.targetEmail ?? '' },
          actor:
            r.actorId === null
              ? null
              : { id: r.actorId, name: r.actorName ?? '', email: r.actorEmail ?? '' },
          reason: r.reason,
          before: scalarRecord(r.before),
          after: scalarRecord(r.after),
        },
      ];
    });
    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total: totalRow?.total ?? 0,
    };
  }

  audit(query: PlatformAuditQuery): Promise<PlatformAuditList> {
    return this.auditEntries(this.db, query);
  }

  // -------------------------------------------------------------------------------------------
  // Resumen
  // -------------------------------------------------------------------------------------------

  async overview(now = new Date()): Promise<PlatformOverview> {
    const db = this.db;
    const day = startOfUtcDay(now);
    const month = startOfUtcMonth(now);
    const since = new Date(day.getTime() - (PLATFORM_COST_DAYS - 1) * 86_400_000);

    const [totals] = await db.$queryRaw<
      {
        organizations: number;
        active: number;
        suspended: number;
        demos: number;
        users: number;
        jobs: number;
        interviews: number;
        today: number;
      }[]
    >`
      SELECT
        (SELECT count(*) FROM "Organization" WHERE NOT "isDemo")::int AS organizations,
        (SELECT count(*) FROM "Organization" WHERE NOT "isDemo" AND "suspendedAt" IS NULL)::int AS active,
        (SELECT count(*) FROM "Organization" WHERE NOT "isDemo" AND "suspendedAt" IS NOT NULL)::int AS suspended,
        (SELECT count(*) FROM "Organization" WHERE "isDemo" AND "demoExpiresAt" > ${now})::int AS demos,
        (SELECT count(DISTINCT m."userId") FROM "Membership" m
           JOIN "Organization" o ON o."id" = m."organizationId" WHERE NOT o."isDemo")::int AS users,
        (SELECT count(*) FROM "Job" j
           JOIN "Organization" o ON o."id" = j."organizationId" WHERE NOT o."isDemo")::int AS jobs,
        (SELECT count(*) FROM "Interview" i
           JOIN "Organization" o ON o."id" = i."organizationId" WHERE NOT o."isDemo")::int AS interviews,
        (SELECT count(*) FROM "Interview" i
           JOIN "Organization" o ON o."id" = i."organizationId"
           WHERE NOT o."isDemo" AND i."createdAt" >= ${day})::int AS today`;
    const [ai] = await db.$queryRaw<AiRow[]>`
      SELECT count(*)::int AS calls, (count(*) FILTER (WHERE NOT "success"))::int AS failed,
        coalesce(sum("inputTokens"), 0)::float8 AS input,
        coalesce(sum("outputTokens"), 0)::float8 AS output,
        coalesce(sum("costUsd"), 0)::float8 AS cost,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs") AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY "latencyMs") AS p95
      FROM "AiCall" WHERE "createdAt" >= ${month}`;
    const byProvider = await db.$queryRaw<(AiRow & { provider: string })[]>`
      SELECT "provider", count(*)::int AS calls,
        (count(*) FILTER (WHERE NOT "success"))::int AS failed,
        coalesce(sum("inputTokens"), 0)::float8 AS input,
        coalesce(sum("outputTokens"), 0)::float8 AS output,
        coalesce(sum("costUsd"), 0)::float8 AS cost,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs") AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY "latencyMs") AS p95
      FROM "AiCall" WHERE "createdAt" >= ${month}
      GROUP BY "provider" ORDER BY cost DESC, "provider" LIMIT 20`;
    const byDay = await db.$queryRaw<
      { date: string; provider: string; calls: number; cost: number }[]
    >`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS date, "provider",
        count(*)::int AS calls, coalesce(sum("costUsd"), 0)::float8 AS cost
      FROM "AiCall" WHERE "createdAt" >= ${since}
      GROUP BY 1, 2 ORDER BY 1, 2 LIMIT 600`;
    const [warning] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "Organization" o
      JOIN LATERAL (
        SELECT coalesce(sum(a."costUsd"), 0)::float8 AS cost FROM "AiCall" a
        WHERE a."organizationId" = o."id" AND a."createdAt" >= ${month}
      ) s ON true
      WHERE NOT o."isDemo"
        AND s.cost >= 0.8 * coalesce(o."aiMonthlyBudgetUsd"::float8, ${this.env.ORG_AI_MONTHLY_BUDGET_USD}::float8)
        AND s.cost > 0`;

    const aiThisMonth = aiUsage(
      ai ?? { calls: 0, failed: 0, input: 0, output: 0, cost: 0, p50: null, p95: null },
    );
    return {
      generatedAt: now.toISOString(),
      totals: {
        organizations: totals?.organizations ?? 0,
        activeOrganizations: totals?.active ?? 0,
        suspendedOrganizations: totals?.suspended ?? 0,
        demoOrganizations: totals?.demos ?? 0,
        users: totals?.users ?? 0,
        jobs: totals?.jobs ?? 0,
        interviews: totals?.interviews ?? 0,
        interviewsToday: totals?.today ?? 0,
      },
      aiThisMonth,
      platformBudget: computeBudgetStatus(aiThisMonth.costUsd, this.env.AI_MONTHLY_BUDGET_USD),
      aiCostByProvider: byProvider.map((p) => ({
        ...aiUsage(p),
        provider: p.provider.slice(0, 40),
      })),
      aiCostByDay: byDay.map((d) => ({
        date: d.date,
        provider: d.provider.slice(0, 40),
        calls: d.calls,
        costUsd: Math.round(d.cost * 1e6) / 1e6,
      })),
      voiceThisMonth: await this.voiceUsage(db, month, null),
      orgsOverBudgetWarning: warning?.n ?? 0,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Escrituras (motivo obligatorio, auditadas en la plataforma y en la empresa)
  // -------------------------------------------------------------------------------------------

  /**
   * Registra la acción: detalle completo (motivo, antes, después) en PlatformAuditLog y una entrada
   * mínima `platform.*` en el AuditLog de la empresa (transparencia), con las columnas que el rol
   * tiene concedidas.
   */
  private async record(
    tx: Db,
    input: {
      orgId: string;
      actorId: string;
      action: 'platform.org.suspended' | 'platform.org.unsuspended' | 'platform.org.quotas_updated';
      reason: string;
      before: Record<string, string | number | boolean | null>;
      after: Record<string, string | number | boolean | null>;
    },
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO "PlatformAuditLog" ("id", "organizationId", "actorId", "action", "reason", "before", "after")
      VALUES (${randomUUID()}::uuid, ${input.orgId}::uuid, ${input.actorId}::uuid, ${input.action},
        ${input.reason}, ${JSON.stringify(input.before)}::jsonb, ${JSON.stringify(input.after)}::jsonb)`;
    await tx.$executeRaw`
      INSERT INTO "AuditLog" ("id", "organizationId", "actorId", "action", "targetType", "targetId", "after")
      VALUES (${randomUUID()}::uuid, ${input.orgId}::uuid, ${input.actorId}::uuid, ${input.action},
        'Organization', ${input.orgId}, ${JSON.stringify(input.after)}::jsonb)`;
  }

  private async lockOrg(tx: Db, orgId: string) {
    const [org] = await tx.$queryRaw<
      {
        suspendedAt: Date | null;
        interviewsPerDayLimit: number | null;
        budget: number | null;
      }[]
    >`
      SELECT "suspendedAt", "interviewsPerDayLimit", "aiMonthlyBudgetUsd"::float8 AS "budget"
      FROM "Organization" WHERE "id" = ${orgId}::uuid FOR UPDATE`;
    if (org === undefined) throw notFound();
    return org;
  }

  async updateQuotas(
    orgId: string,
    actorId: string,
    body: PlatformQuotaUpdateRequest,
  ): Promise<PlatformOrgDetail> {
    await this.db.$transaction(async (tx) => {
      const org = await this.lockOrg(tx, orgId);
      const next = {
        interviewsPerDay:
          body.interviewsPerDay === undefined ? org.interviewsPerDayLimit : body.interviewsPerDay,
        monthlyAiBudgetUsd:
          body.monthlyAiBudgetUsd === undefined ? org.budget : body.monthlyAiBudgetUsd,
      };
      await tx.$executeRaw`
        UPDATE "Organization" SET "interviewsPerDayLimit" = ${next.interviewsPerDay}::int,
          "aiMonthlyBudgetUsd" = ${next.monthlyAiBudgetUsd}::numeric, "updatedAt" = now()
        WHERE "id" = ${orgId}::uuid`;
      await this.record(tx, {
        orgId,
        actorId,
        action: 'platform.org.quotas_updated',
        reason: body.reason,
        before: { interviewsPerDay: org.interviewsPerDayLimit, monthlyAiBudgetUsd: org.budget },
        after: next,
      });
    });
    return this.orgDetail(orgId);
  }

  async suspend(orgId: string, actorId: string, reason: string): Promise<PlatformOrgDetail> {
    await this.db.$transaction(async (tx) => {
      const org = await this.lockOrg(tx, orgId);
      if (org.suspendedAt !== null) throw conflict('Organization is already suspended');
      // Anti autobloqueo: un admin no suspende su propia empresa.
      const [member] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM "Membership"
        WHERE "organizationId" = ${orgId}::uuid AND "userId" = ${actorId}::uuid`;
      if ((member?.n ?? 0) > 0) throw conflict('Admins cannot suspend their own organization');
      await tx.$executeRaw`
        UPDATE "Organization" SET "suspendedAt" = now(), "updatedAt" = now()
        WHERE "id" = ${orgId}::uuid`;
      await this.record(tx, {
        orgId,
        actorId,
        action: 'platform.org.suspended',
        reason,
        before: { status: 'ACTIVE' },
        after: { status: 'SUSPENDED' },
      });
    });
    return this.orgDetail(orgId);
  }

  async unsuspend(orgId: string, actorId: string, reason: string): Promise<PlatformOrgDetail> {
    await this.db.$transaction(async (tx) => {
      const org = await this.lockOrg(tx, orgId);
      if (org.suspendedAt === null) throw conflict('Organization is not suspended');
      await tx.$executeRaw`
        UPDATE "Organization" SET "suspendedAt" = NULL, "updatedAt" = now()
        WHERE "id" = ${orgId}::uuid`;
      await this.record(tx, {
        orgId,
        actorId,
        action: 'platform.org.unsuspended',
        reason,
        before: { status: 'SUSPENDED' },
        after: { status: 'ACTIVE' },
      });
    });
    return this.orgDetail(orgId);
  }
}
