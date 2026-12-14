import {
  interviewStatusSchema,
  type PlatformAiSpend,
  type PlatformAiSpendQuery,
} from '@hiremind/shared';
import { badRequest } from '../common/api-error.js';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import {
  aiSpendMonthBounds,
  GROUP_SQL,
  toSpendItem,
  type SpendAggRow,
  type SpendLookups,
} from './ai-spend.helpers.js';

/** Cliente o transacción: el panel de la plataforma usa su rol propio; el de una empresa, su RLS. */
export type SpendDb = Pick<PrismaClient, '$queryRaw'>;

/**
 * Gasto de IA de un mes, agrupado y paginado. Quién puede ver qué lo decide quien llama: la
 * plataforma pasa su conexión (todas las empresas); una empresa pasa su transacción con RLS y
 * además fija `query.orgId` a la suya.
 */
export async function runAiSpend(
  db: SpendDb,
  query: PlatformAiSpendQuery,
  now = new Date(),
): Promise<PlatformAiSpend> {
  const bounds = aiSpendMonthBounds(query.month, now);
  if (bounds === null) throw badRequest('Month out of range');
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

  const lookups = await spendLookups(db, query.groupBy, rows);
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
async function spendLookups(
  db: SpendDb,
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
