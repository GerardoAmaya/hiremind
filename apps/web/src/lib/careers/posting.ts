// Solo constantes sin zod y tipos: lo usan componentes del cliente de la página de empleos.
import {
  LOGO_VERSION_PATTERN,
  ORG_SLUG_PARAM_PATTERN,
  type CountryCode,
  type JobLocation,
  type SalaryRange,
} from '@hiremind/shared';

/**
 * Formato de los datos de publicación (careers polish) y enlaces derivados. Puro: lo usan las
 * páginas del servidor, los componentes del cliente y las imágenes OpenGraph.
 */

/** Nombre del país en el idioma pedido (Intl.DisplayNames); el código si no hay datos. */
export function countryName(code: CountryCode | string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** "San Salvador, El Salvador" o solo el país. */
export function formatLocation(location: JobLocation | null, locale: string): string | null {
  if (location === null) return null;
  const country = countryName(location.country, locale);
  return location.city ? `${location.city}, ${country}` : country;
}

/**
 * Versión corta para filas densas: "San Salvador, SV" (ciudad y código de país) o, sin ciudad, el
 * nombre del país.
 */
export function formatShortLocation(location: JobLocation | null, locale: string): string | null {
  if (location === null) return null;
  return location.city
    ? `${location.city}, ${location.country}`
    : countryName(location.country, locale);
}

/** "USD 1,800–2,600" (o un solo monto si min = max), sin decimales. */
export function formatSalaryRange(salary: SalaryRange, locale: string): string {
  const format = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: salary.currency,
    currencyDisplay: 'code',
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
    // En español Intl no agrupa los números de 4 cifras ("9000-12.500"): se fuerza el separador
    // para que el rango se lea parejo ("9.000-12.500").
    useGrouping: 'always',
  });
  if (salary.min === salary.max) return format.format(salary.min);
  // formatRange une con el separador correcto del idioma ("USD 1,800–2,600").
  return format.formatRange(salary.min, salary.max);
}

/**
 * URL same-origin del logo (vía el rewrite /api hacia la API). El slug y la versión se validan:
 * nunca se arma una URL con datos que no cumplan el patrón.
 */
export function logoPath(slug: string, version: string | null): string | null {
  if (version === null || !LOGO_VERSION_PATTERN.test(version)) return null;
  if (!ORG_SLUG_PARAM_PATTERN.test(slug)) return null;
  return `/api/v1/careers/${slug}/logo?v=${version}`;
}

/** Host visible de un sitio web ("acme.com"), sin protocolo ni "www.". */
export function websiteHost(website: string): string {
  try {
    return new URL(website).hostname.replace(/^www\./, '');
  } catch {
    return website;
  }
}

/** Solo se pinta como enlace un https:// válido (defensa extra sobre el contrato). */
export function safeWebsite(website: string | null): string | null {
  if (website === null) return null;
  try {
    const url = new URL(website);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** Enlaces para compartir: solo URLs fijas de LinkedIn y WhatsApp con parámetros codificados. */
export function shareLinks(url: string, message: string): { linkedin: string; whatsapp: string } {
  return {
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`,
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${message} ${url}`)}`,
  };
}
