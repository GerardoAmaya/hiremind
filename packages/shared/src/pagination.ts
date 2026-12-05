import { z } from 'zod';

/**
 * Paginación por cursor (keyset) de los listados que crecen con el uso: candidatos, entrevistas,
 * vacantes, aplicaciones, "Mis aplicaciones" y la actividad de una empresa en el panel de admin.
 *
 * Contrato común:
 * - Query: `?cursor=<opaco>&limit=<1..PAGE_LIMIT_MAX>` (por defecto PAGE_LIMIT_DEFAULT), más los
 *   filtros propios de cada listado. Esquemas estrictos: un parámetro de más es 400.
 * - Respuesta: `{ items, nextCursor }`. `nextCursor` es null en la última página; para la
 *   siguiente se manda tal cual, con los MISMOS filtros (si cambian, se empieza sin cursor).
 * - Orden estable: fecha descendente y, a igualdad, id descendente. El cursor guarda solo esa
 *   pareja (fecha ISO + uuid) en base64url: no lleva empresa ni permisos, así que un cursor de
 *   otra empresa no abre nada (la consulta sigue filtrada por la empresa de la sesión y RLS).
 * - Un cursor mal formado o un límite fuera de rango es 400 (nunca se ignora en silencio).
 */
export const PAGE_LIMIT_DEFAULT = 25;
export const PAGE_LIMIT_MAX = 100;
/** Largo máximo del cursor en la query (fecha ISO + uuid en JSON y base64url caben de sobra). */
export const PAGE_CURSOR_MAX = 160;

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url sin relleno de un texto ASCII (sin depender de Buffer ni de btoa). */
function toBase64Url(ascii: string): string {
  let out = '';
  for (let i = 0; i < ascii.length; i += 3) {
    const a = ascii.charCodeAt(i);
    const b = i + 1 < ascii.length ? ascii.charCodeAt(i + 1) : 0;
    const c = i + 2 < ascii.length ? ascii.charCodeAt(i + 2) : 0;
    const n = (a << 16) | (b << 8) | c;
    out += BASE64URL.charAt((n >> 18) & 63) + BASE64URL.charAt((n >> 12) & 63);
    if (i + 1 < ascii.length) out += BASE64URL.charAt((n >> 6) & 63);
    if (i + 2 < ascii.length) out += BASE64URL.charAt(n & 63);
  }
  return out;
}

/** Inverso de toBase64Url; null si no es base64url válido o no da ASCII imprimible. */
function fromBase64Url(text: string): string | null {
  if (text.length % 4 === 1) return null;
  let out = '';
  for (let i = 0; i < text.length; i += 4) {
    const chunk = text.slice(i, i + 4);
    // El texto ya pasó por /^[A-Za-z0-9_-]+$/: un carácter = una unidad de código.
    const values = Array.from({ length: chunk.length }, (_, k) =>
      BASE64URL.indexOf(chunk.charAt(k)),
    );
    if (values.some((v) => v < 0)) return null;
    const [a = 0, b = 0, c = 0, d = 0] = values;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    out += String.fromCharCode((n >> 16) & 255);
    if (chunk.length > 2) out += String.fromCharCode((n >> 8) & 255);
    if (chunk.length > 3) out += String.fromCharCode(n & 255);
  }
  return /^[\x20-\x7E]*$/.test(out) ? out : null;
}

/** Posición en el orden (fecha desc, id desc): la última fila de la página anterior. */
export interface PageCursor {
  readonly at: Date;
  readonly id: string;
}

const cursorPayloadSchema = z.strictObject({ t: z.iso.datetime(), id: z.uuid() });

export function encodePageCursor(cursor: PageCursor): string {
  return toBase64Url(JSON.stringify({ t: cursor.at.toISOString(), id: cursor.id }));
}

/** null si el cursor no es uno emitido por encodePageCursor (formato, JSON o campos). */
export function decodePageCursor(raw: string): PageCursor | null {
  if (raw.length === 0 || raw.length > PAGE_CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    return null;
  }
  const json = fromBase64Url(raw);
  if (json === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = cursorPayloadSchema.safeParse(value);
  if (!parsed.success) return null;
  const at = new Date(parsed.data.t);
  return Number.isNaN(at.getTime()) ? null : { at, id: parsed.data.id.toLowerCase() };
}

/** `?cursor=`: texto opaco que se decodifica aquí; uno inválido hace fallar la query (400). */
export const pageCursorSchema = z
  .string()
  .max(PAGE_CURSOR_MAX)
  .transform((raw, ctx) => {
    const cursor = decodePageCursor(raw);
    if (cursor === null) {
      ctx.addIssue({ code: 'custom', message: 'invalid cursor' });
      return z.NEVER;
    }
    return cursor;
  });

/** `?limit=`: entero decimal 1..PAGE_LIMIT_MAX (sin signos, espacios ni notación científica). */
export const pageLimitSchema = z
  .string()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(PAGE_LIMIT_MAX))
  .default(PAGE_LIMIT_DEFAULT);

/** Campos de query de toda lista paginada; se esparcen en el strictObject de cada listado. */
export const pageQueryFields = {
  cursor: pageCursorSchema.optional(),
  limit: pageLimitSchema,
};

export interface PageQuery {
  readonly cursor?: PageCursor | undefined;
  readonly limit: number;
}

/** Respuesta paginada: los elementos de la página y el cursor de la siguiente (o null). */
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    // Tolera una API anterior sin el campo durante un despliegue (se toma como última página).
    nextCursor: z.string().max(PAGE_CURSOR_MAX).nullable().default(null),
  });
}

export interface Page<T> {
  readonly items: T[];
  readonly nextCursor: string | null;
}
