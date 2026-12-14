import {
  aiSpendMonthKey,
  aiSpendMonths,
  type PlatformAiSpendGroupBy,
  type PlatformAiSpendItem,
} from '@hiremind/shared';
import { Prisma } from '../generated/prisma/client.js';

/** Límites [inicio, fin) del mes UTC, o null si el mes queda fuera de la ventana consultable. */
export function aiSpendMonthBounds(
  month: string | undefined,
  now: Date,
): { key: string; start: Date; end: Date } | null {
  const key = month ?? aiSpendMonthKey(now);
  if (!aiSpendMonths(now).includes(key)) return null;
  const [year, mon] = key.split('-').map(Number) as [number, number];
  return {
    key,
    start: new Date(Date.UTC(year, mon - 1, 1)),
    end: new Date(Date.UTC(year, mon, 1)),
  };
}

/** Id corto de una entrevista para mostrarla sin datos del candidato. */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * Fragmentos fijos por agrupación (lista blanca: nada del cliente llega al SQL como texto).
 * `join` solo se usa al agrupar por vacante: el gasto sin `jobId` propio toma la vacante de su
 * entrevista (COALESCE), sin consultas extra al escribir la llamada.
 */
export const GROUP_SQL: Record<PlatformAiSpendGroupBy, { key: Prisma.Sql; join: Prisma.Sql }> = {
  task: { key: Prisma.sql`a."task"::text`, join: Prisma.empty },
  org: { key: Prisma.sql`a."organizationId"::text`, join: Prisma.empty },
  job: {
    key: Prisma.sql`COALESCE(a."jobId", ai."jobId")::text`,
    join: Prisma.sql`LEFT JOIN "Interview" ai ON ai."id" = a."interviewId"`,
  },
  interview: { key: Prisma.sql`a."interviewId"::text`, join: Prisma.empty },
};

export interface SpendAggRow {
  key: string | null;
  calls: number;
  failed: number;
  input: number;
  output: number;
  cost: number;
  orgFallback: string | null;
  jobFallback: string | null;
}

export interface SpendLookups {
  orgs: Map<string, string>;
  jobs: Map<string, { title: string; orgId: string }>;
  interviews: Map<string, { status: PlatformAiSpendItem['status']; jobId: string }>;
}

const money = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Arma la fila de respuesta a partir del agregado y los nombres ya resueltos. */
export function toSpendItem(
  groupBy: PlatformAiSpendGroupBy,
  row: SpendAggRow,
  lookups: SpendLookups,
  totalCost: number,
): PlatformAiSpendItem {
  const base = {
    calls: row.calls,
    failedCalls: row.failed,
    inputTokens: Math.round(row.input),
    outputTokens: Math.round(row.output),
    costUsd: money(row.cost),
    share: totalCost > 0 ? Math.min(1, Math.max(0, row.cost / totalCost)) : 0,
    status: null as PlatformAiSpendItem['status'],
  };
  const orgName = (id: string | null) => (id === null ? null : (lookups.orgs.get(id) ?? null));
  const none = { key: null, label: null, secondaryLabel: null, orgId: null, orgName: null };

  if (row.key === null) {
    return { ...base, ...none, unattributed: true, deleted: false };
  }
  if (groupBy === 'task') {
    return { ...base, ...none, key: row.key, unattributed: false, deleted: false };
  }
  if (groupBy === 'org') {
    const name = orgName(row.key);
    return {
      ...base,
      ...none,
      key: row.key,
      label: name,
      orgId: row.key,
      orgName: name,
      unattributed: false,
      deleted: name === null,
    };
  }
  if (groupBy === 'job') {
    const job = lookups.jobs.get(row.key);
    const orgId = job?.orgId ?? row.orgFallback;
    return {
      ...base,
      key: row.key,
      label: job?.title ?? null,
      secondaryLabel: orgName(orgId),
      orgId,
      orgName: orgName(orgId),
      unattributed: false,
      deleted: job === undefined,
    };
  }
  const interview = lookups.interviews.get(row.key);
  const jobId = interview?.jobId ?? row.jobFallback;
  const job = jobId === null ? undefined : lookups.jobs.get(jobId);
  const orgId = job?.orgId ?? row.orgFallback;
  return {
    ...base,
    key: row.key,
    label: shortId(row.key),
    secondaryLabel: job?.title ?? null,
    orgId,
    orgName: orgName(orgId),
    status: interview?.status ?? null,
    unattributed: false,
    deleted: interview === undefined,
  };
}
