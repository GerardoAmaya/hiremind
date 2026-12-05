import { PAGE_LIMIT_MAX, type Page } from '@hiremind/shared';

/** Página pedida por la web: cursor opaco de la respuesta anterior y tamaño (lo valida la API). */
export interface PageParams {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

/**
 * Query string con solo los campos definidos, en el orden dado (URLs estables y fáciles de
 * probar). Los valores van codificados por URLSearchParams.
 */
export function toQuery(
  fields: Record<string, string | number | boolean | undefined | null>,
): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    params.set(name, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Tope de páginas al recorrer una lista entera para un selector (100 x 10 = 1000 filas). */
export const COLLECT_MAX_PAGES = 10;

/**
 * Recorre las páginas de una lista hasta el final o hasta COLLECT_MAX_PAGES (selectores que
 * necesitan todas las opciones, p. ej. las vacantes abiertas). Nunca un bucle sin fin.
 */
export async function collectPages<T>(load: (page: PageParams) => Promise<Page<T>>): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < COLLECT_MAX_PAGES; i++) {
    const page = await load({ cursor, limit: PAGE_LIMIT_MAX });
    items.push(...page.items);
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return items;
}
