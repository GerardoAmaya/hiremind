import { PLATFORM_COST_DAYS, type AiCostByDay } from '@hiremind/shared';

export interface CostChartData {
  /** Días YYYY-MM-DD (UTC), del más viejo al más nuevo, incluidos los días sin llamadas. */
  readonly days: string[];
  /** Proveedores en orden alfabético (orden estable para asignar tonos). */
  readonly providers: string[];
  readonly values: Record<string, Record<string, number>>;
  readonly total: number;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Arma la serie de costo por día y proveedor para la gráfica: la API omite los días sin llamadas,
 * aquí se rellenan con 0 para que el eje muestre los últimos PLATFORM_COST_DAYS días completos.
 */
export function buildCostChart(
  rows: readonly AiCostByDay[],
  generatedAt: string,
  days = PLATFORM_COST_DAYS,
): CostChartData {
  const end = new Date(generatedAt);
  const list: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - i));
    list.push(isoDay(d));
  }
  const inRange = new Set(list);
  const values: Record<string, Record<string, number>> = {};
  const providers = new Set<string>();
  let total = 0;
  for (const row of rows) {
    if (!inRange.has(row.date)) continue;
    providers.add(row.provider);
    const day = (values[row.date] ??= {});
    day[row.provider] = (day[row.provider] ?? 0) + row.costUsd;
    total += row.costUsd;
  }
  return { days: list, providers: [...providers].sort(), values, total };
}
