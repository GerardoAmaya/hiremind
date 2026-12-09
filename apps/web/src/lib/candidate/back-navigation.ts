import { sanitizeCandidateReturnTo } from '@hiremind/shared';

/**
 * "Volver atrás" del área de la cuenta de candidato: vuelve en el historial solo si la entrada
 * anterior es de este mismo sitio; si no (pestaña nueva, link del correo), va a la última página
 * de empleos visitada en esta pestaña o, si no hay, al inicio.
 */

const LAST_CAREERS_KEY = 'hm:last-careers-path';
export const BACK_HOME = '/';

interface NavigationLike {
  readonly canGoBack?: unknown;
}

/**
 * ¿La entrada anterior del historial es de este sitio? Con la Navigation API, `canGoBack` solo
 * cuenta entradas del mismo origen. Sin ella, el documento llegó desde una página propia.
 */
export function canGoBackInSite(win: Window = window): boolean {
  const navigation = (win as Window & { navigation?: NavigationLike }).navigation;
  if (typeof navigation?.canGoBack === 'boolean') return navigation.canGoBack;
  try {
    const referrer = win.document.referrer;
    return (
      win.history.length > 1 && referrer !== '' && new URL(referrer).origin === win.location.origin
    );
  } catch {
    return false;
  }
}

/** Recuerda la última página pública de empleos de la pestaña (vacante o página de la empresa). */
export function rememberCareersPath(pathname: string, storage?: Storage): void {
  const safe = sanitizeCandidateReturnTo(pathname);
  if (safe === null || !safe.startsWith('/careers/')) return;
  // Confirmar y borrar datos no son destinos para "volver".
  if (safe.startsWith('/careers/confirm') || safe.startsWith('/careers/delete')) return;
  try {
    (storage ?? window.sessionStorage).setItem(LAST_CAREERS_KEY, safe);
  } catch {
    // Sin almacenamiento (modo privado estricto): "volver" cae al inicio.
  }
}

/** Destino de "volver" sin historial propio: la última página de empleos (saneada) o el inicio. */
export function backFallbackHref(storage?: Storage): string {
  try {
    const stored = (storage ?? window.sessionStorage).getItem(LAST_CAREERS_KEY);
    const safe = sanitizeCandidateReturnTo(stored);
    return safe?.startsWith('/careers/') === true ? safe : BACK_HOME;
  } catch {
    return BACK_HOME;
  }
}

/**
 * Página de empleos de la empresa (`/careers/<slug>`) que la persona visitó por última vez en esta
 * pestaña, o null si no hay ninguna. Es el "inicio" del área de la cuenta de candidato: la cuenta
 * sirve para varias empresas, así que solo se sabe por dónde llegó.
 */
export function lastCareersCompanyHref(storage?: Storage): string | null {
  const stored = backFallbackHref(storage);
  const slug = /^\/careers\/([a-z0-9-]+)/.exec(stored)?.[1];
  // confirm y delete son rutas propias, no empresas (rememberCareersPath ya no las guarda).
  return slug === undefined || slug === 'confirm' || slug === 'delete' ? null : `/careers/${slug}`;
}
