// Sin zod: la cabecera de /careers (selector de idioma) usa este módulo en el navegador.
import { LOCALE_VALUES, type Locale } from '@hiremind/shared';

export const LOCALES: readonly Locale[] = LOCALE_VALUES;
export const DEFAULT_LOCALE: Locale = 'es';
// Cookie de preferencia de idioma: no es sensible, la lee y escribe el cliente.
export const LOCALE_COOKIE = 'hm_locale';
/** Idioma forzado por el proxy SOLO en la página insertable de vacantes (?lang=). */
export const EMBED_LOCALE_HEADER = 'x-hm-embed-locale';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Elige el idioma: primero la cookie del usuario, luego Accept-Language, y si no, español.
 * Sin rutas por idioma (/es, /en): la URL es la misma y el idioma viaja en la cookie.
 */
export function resolveLocale(
  cookieValue: string | undefined,
  acceptLanguage: string | null,
): Locale {
  if (isLocale(cookieValue)) return cookieValue;
  if (!acceptLanguage) return DEFAULT_LOCALE;

  const ranked = acceptLanguage
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      const weight = q ? Number.parseFloat(q.trim().slice(2)) : 1;
      return {
        lang: tag.toLowerCase().split('-')[0] ?? '',
        weight: Number.isNaN(weight) ? 0 : weight,
      };
    })
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight);

  return ranked.map((entry) => entry.lang).find(isLocale) ?? DEFAULT_LOCALE;
}
