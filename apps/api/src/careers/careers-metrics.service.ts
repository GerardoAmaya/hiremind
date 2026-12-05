import { Injectable, Logger } from '@nestjs/common';
import {
  CAREERS_METRICS_RETENTION_DAYS,
  type CareersEvent,
  type CareersMetrics,
  type CareersMetricsRange,
  type CareersMetricsTotals,
} from '@hiremind/shared';
import { Prisma } from '../generated/prisma/client.js';
import { DbService } from '../db/db.service.js';

/** jobId de la fila de la página de la empresa (no es una vacante; la columna no tiene FK). */
export const COMPANY_PAGE_JOB_ID = '00000000-0000-0000-0000-000000000000';

export type CareersCounter = 'pageViews' | 'applyStarts' | 'submissions' | 'confirmations';

/**
 * Columna de cada contador. Lista cerrada de identificadores fijos: nunca sale de la entrada del
 * usuario (el tipo de evento ya pasó por la lista blanca de Zod y se traduce aquí).
 */
const COUNTER_COLUMN: Record<CareersCounter, Prisma.Sql> = {
  pageViews: Prisma.raw('"pageViews"'),
  applyStarts: Prisma.raw('"applyStarts"'),
  submissions: Prisma.raw('"submissions"'),
  confirmations: Prisma.raw('"confirmations"'),
};

const DAY_MS = 24 * 60 * 60 * 1000;
const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

/** Día UTC (YYYY-MM-DD) de una fecha. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

function addDays(day: string, delta: number): string {
  return utcDay(new Date(Date.parse(`${day}T00:00:00.000Z`) + delta * DAY_MS));
}

/**
 * Heurística de bots y clientes automáticos por User-Agent. Sin UA (o uno ridículamente corto)
 * tampoco cuenta: un navegador real siempre lo manda.
 */
// Sin "telegram", "whatsapp", "slack", "discord" ni "preview": los navegadores dentro de esas apps
// los incluyen en su UA y son personas reales; sus crawlers de vista previa ya caen en "bot" (y
// no ejecutan JavaScript). El fetcher de WhatsApp solo se reconoce por su forma "WhatsApp/x.y".
const BOT_UA =
  /bot|crawl|spider|slurp|scrap|headless|lighthouse|pagespeed|gtmetrix|facebookexternalhit|^whatsapp\/|embedly|curl|wget|python|httpclient|http-client|axios|node-fetch|undici|go-http|java\/|okhttp|libwww|monitor|uptime|pingdom|phantom|selenium|puppeteer|playwright/i;

export function isLikelyBot(userAgent: string | undefined): boolean {
  if (userAgent === undefined || userAgent.trim().length < 20) return true;
  return BOT_UA.test(userAgent);
}

/** Cabeceras que deciden si un beacon se cuenta (todas opcionales). */
export interface BeaconSignals {
  userAgent?: string | undefined;
  dnt?: string | undefined;
  gpc?: string | undefined;
  purpose?: string | undefined;
  secPurpose?: string | undefined;
}

/**
 * ¿Se cuenta este beacon? No con Do Not Track ni Global Privacy Control (la persona pidió no ser
 * medida), ni en un prefetch/prerender, ni si parece un bot.
 */
export function shouldCount(signals: BeaconSignals): boolean {
  if (signals.dnt === '1' || signals.gpc === '1') return false;
  const prefetch = /prefetch|prerender/i;
  if (prefetch.test(signals.purpose ?? '') || prefetch.test(signals.secPurpose ?? '')) return false;
  return !isLikelyBot(signals.userAgent);
}

const emptyTotals = (): CareersMetricsTotals => ({
  companyViews: 0,
  views: 0,
  applyStarts: 0,
  submissions: 0,
  confirmations: 0,
});

interface MetricRow {
  day: Date;
  jobId: string;
  pageViews: number;
  applyStarts: number;
  submissions: number;
  confirmations: number;
}

/** Suma una fila a unos totales (la de la empresa solo aporta visitas a la página de empresa). */
function addRow(target: CareersMetricsTotals, row: MetricRow): void {
  if (row.jobId === COMPANY_PAGE_JOB_ID) {
    target.companyViews += row.pageViews;
    return;
  }
  target.views += row.pageViews;
  target.applyStarts += row.applyStarts;
  target.submissions += row.submissions;
  target.confirmations += row.confirmations;
}

/**
 * Contadores diarios de la página de empleos. Escribir nunca rompe el flujo que lo llama (una
 * aplicación no falla porque falle una métrica): los errores se registran sin datos y se sigue.
 */
@Injectable()
export class CareersMetricsService {
  private readonly logger = new Logger('CareersMetrics');

  constructor(private readonly db: DbService) {}

  /** Suma 1 al contador del día (upsert atómico: INSERT ... ON CONFLICT, parametrizado). */
  async increment(
    orgId: string,
    jobId: string | null,
    counter: CareersCounter,
    at: Date = new Date(),
  ): Promise<void> {
    const column = COUNTER_COLUMN[counter];
    const day = utcDay(at);
    const target = jobId ?? COMPANY_PAGE_JOB_ID;
    try {
      await this.db.asOrg(
        orgId,
        (tx) =>
          tx.$executeRaw`
          INSERT INTO "CareersMetric" ("organizationId", "day", "jobId", ${column}, "updatedAt")
          VALUES (${orgId}::uuid, ${day}::date, ${target}::uuid, 1, now())
          ON CONFLICT ("organizationId", "day", "jobId")
          DO UPDATE SET ${column} = "CareersMetric".${column} + 1, "updatedAt" = now()`,
      );
    } catch (error) {
      this.logger.warn(`Could not record a careers metric (${errorName(error)})`);
    }
  }

  /**
   * Beacon público ya validado. Solo cuenta para la página de una empresa pública o para una
   * vacante publicada Y abierta de esa empresa: nadie puede inflar contadores de otra cosa.
   */
  async recordEvent(orgId: string, event: CareersEvent, isPublicJob: boolean): Promise<void> {
    if (event.jobId !== undefined && !isPublicJob) return;
    const counter: CareersCounter = event.type === 'view' ? 'pageViews' : 'applyStarts';
    await this.increment(orgId, event.jobId ?? null, counter);
  }

  /** Panel de la empresa: totales, serie diaria sin huecos y embudo por vacante. */
  async metrics(
    orgId: string,
    days: CareersMetricsRange,
    now: Date = new Date(),
  ): Promise<CareersMetrics> {
    const to = utcDay(now);
    const from = addDays(to, -(days - 1));
    const previousFrom = addDays(from, -days);
    const { rows, jobs } = await this.db.asOrg(orgId, async (tx) => {
      const rows = await tx.careersMetric.findMany({
        where: { day: { gte: new Date(`${previousFrom}T00:00:00.000Z`) } },
        select: {
          day: true,
          jobId: true,
          pageViews: true,
          applyStarts: true,
          submissions: true,
          confirmations: true,
        },
      });
      const jobIds = [
        ...new Set(rows.map((row) => row.jobId).filter((id) => id !== COMPANY_PAGE_JOB_ID)),
      ];
      const jobs = await tx.job.findMany({
        where: { OR: [{ id: { in: jobIds } }, { published: true, status: 'OPEN' }] },
        select: { id: true, title: true, published: true, status: true },
        take: 500,
      });
      return { rows, jobs };
    });

    const totals = emptyTotals();
    const previous = emptyTotals();
    const byDay = new Map<string, CareersMetricsTotals>();
    for (let index = 0; index < days; index += 1) byDay.set(addDays(from, index), emptyTotals());
    const byJob = new Map<string, CareersMetricsTotals>();
    for (const row of rows) {
      const day = utcDay(row.day);
      if (day < from) {
        if (day >= previousFrom) addRow(previous, row);
        continue;
      }
      if (day > to) continue;
      addRow(totals, row);
      const point = byDay.get(day);
      if (point !== undefined) addRow(point, row);
      if (row.jobId !== COMPANY_PAGE_JOB_ID) {
        const funnel = byJob.get(row.jobId) ?? emptyTotals();
        addRow(funnel, row);
        byJob.set(row.jobId, funnel);
      }
    }

    // Vacantes que ya no existen se omiten (sus contadores siguen en los totales).
    const jobRows = jobs
      .map((job) => {
        const funnel = byJob.get(job.id) ?? emptyTotals();
        return {
          jobId: job.id,
          title: job.title,
          published: job.published && job.status === 'OPEN',
          views: funnel.views,
          applyStarts: funnel.applyStarts,
          submissions: funnel.submissions,
          confirmations: funnel.confirmations,
        };
      })
      .sort(
        (a, b) =>
          b.views - a.views || b.submissions - a.submissions || a.title.localeCompare(b.title),
      );

    return {
      days,
      from,
      to,
      totals,
      previous,
      series: [...byDay.entries()].map(([day, point]) => ({ day, ...point })),
      jobs: jobRows,
    };
  }

  /**
   * Retención: borra los contadores más viejos que CAREERS_METRICS_RETENTION_DAYS de todas las
   * empresas. La política de RLS solo deja ver y borrar esas filas con la bandera activa.
   */
  async purgeExpired(now: Date = new Date()): Promise<number> {
    const cutoff = addDays(utcDay(now), -CAREERS_METRICS_RETENTION_DAYS);
    return this.db.purgeCareersMetrics(cutoff);
  }
}
