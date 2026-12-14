/**
 * Texto literal para `contains` de Prisma: en PostgreSQL termina en un ILIKE y Prisma no escapa
 * `%`, `_` ni `\`, así que sin esto "100%" o "_" actuarían como comodines.
 */
export function likeLiteral(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}
