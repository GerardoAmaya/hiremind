import { encodePageCursor, type Page, type PageCursor, type PageQuery } from '@hiremind/shared';

/*
 * Ayudantes de la paginación por cursor (keyset) con Prisma. Orden estable: `field` descendente y,
 * a igualdad, `id` descendente. Se pide una fila de más para saber si hay otra página sin un
 * count(*) extra. Las consultas siguen pasando por db.tenant (extensión + RLS): el cursor solo
 * dice "desde dónde", nunca "de quién".
 */

type KeysetAfter<F extends string> = {
  OR: ({ [K in F]: { lt: Date } } | ({ [K in F]: Date } & { id: { lt: string } }))[];
};

/** Filas estrictamente después del cursor en el orden (field desc, id desc); {} sin cursor. */
export function keysetAfter<F extends string>(
  cursor: PageCursor | undefined,
  field: F,
): KeysetAfter<F> | Record<string, never> {
  if (cursor === undefined) return {};
  return {
    OR: [
      { [field]: { lt: cursor.at } } as { [K in F]: { lt: Date } },
      { [field]: cursor.at, id: { lt: cursor.id } } as { [K in F]: Date } & { id: { lt: string } },
    ],
  };
}

/** orderBy de Prisma que acompaña a keysetAfter. */
export function keysetOrder<F extends string>(field: F): [{ [K in F]: 'desc' }, { id: 'desc' }] {
  return [{ [field]: 'desc' } as { [K in F]: 'desc' }, { id: 'desc' }];
}

/** `take` de Prisma: una fila de más para detectar la página siguiente. */
export function keysetTake(query: PageQuery): number {
  return query.limit + 1;
}

/**
 * Recorta a `limit` filas y emite el cursor de la última si sobró alguna. `at` lee la fecha del
 * orden de cada fila (siempre presente en las filas que entran al listado).
 */
export function toPage<R extends { id: string }, T>(
  rows: readonly R[],
  query: PageQuery,
  at: (row: R) => Date,
  map: (row: R) => T,
): Page<T> {
  const items = rows.slice(0, query.limit);
  const last = items.at(-1);
  const nextCursor =
    rows.length > query.limit && last !== undefined
      ? encodePageCursor({ at: at(last), id: last.id })
      : null;
  return { items: items.map(map), nextCursor };
}
