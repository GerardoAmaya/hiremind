import { AUTH_COOKIES } from '@hiremind/shared';

export const DEFAULT_AFTER_LOGIN = '/app';
const PROTECTED_PREFIX = '/app';
// Origen ficticio solo para resolver la ruta y comprobar que no escapa del propio sitio.
const PROBE_ORIGIN = 'http://hiremind.invalid';

/**
 * Devuelve `next` solo si es una ruta relativa del mismo origen; si no, la ruta por defecto.
 * Bloquea redirecciones abiertas: `//evil.com`, `/\evil.com`, `https://...`, `javascript:` y
 * caracteres de control que algunos navegadores ignoran al parsear.
 */
export function safeNextPath(next: string | null | undefined, fallback = DEFAULT_AFTER_LOGIN) {
  if (!next || next.length > 2048) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  // eslint-disable-next-line no-control-regex -- buscamos justo caracteres de control.
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
  try {
    const url = new URL(next, PROBE_ORIGIN);
    if (url.origin !== PROBE_ORIGIN) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

export function isProtectedPath(pathname: string): boolean {
  return pathname === PROTECTED_PREFIX || pathname.startsWith(`${PROTECTED_PREFIX}/`);
}

/**
 * Filtro optimista del proxy: sin ninguna cookie de sesión no tiene sentido pintar /app.
 * No es autorización (eso vive en la API); solo evita un viaje inútil.
 * Devuelve la URL de login a la que redirigir o null si se deja pasar.
 */
export function loginRedirectFor(
  pathname: string,
  search: string,
  hasCookie: (name: string) => boolean,
): string | null {
  if (!isProtectedPath(pathname)) return null;
  if (hasCookie(AUTH_COOKIES.access) || hasCookie(AUTH_COOKIES.refresh)) return null;
  const next = safeNextPath(`${pathname}${search}`);
  return `/login?${new URLSearchParams({ next }).toString()}`;
}
