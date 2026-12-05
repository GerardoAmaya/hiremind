import { CANDIDATE_ACCOUNT_COOKIES, sanitizeCandidateReturnTo } from '@hiremind/shared';

export const CANDIDATE_SIGN_IN_PATH = '/candidate/sign-in';
/** Sección de la política de datos que cubre la cuenta de candidato (la que se acepta al entrar). */
export const CANDIDATE_PRIVACY_PATH = '/privacy#candidate-account';
/** Páginas de la cuenta que exigen sesión (el proxy redirige sin ninguna cookie de candidato). */
const CANDIDATE_PRIVATE = ['/candidate/profile', '/candidate/applications'] as const;

/** Link a "Entrar" que vuelve a `returnTo` (solo /careers o /candidate; lo demás se descarta). */
export function signInHref(returnTo?: string | null): string {
  const safe = sanitizeCandidateReturnTo(returnTo);
  if (safe === null) return CANDIDATE_SIGN_IN_PATH;
  return `${CANDIDATE_SIGN_IN_PATH}?${new URLSearchParams({ returnTo: safe }).toString()}`;
}

export function isCandidatePrivatePath(pathname: string): boolean {
  return CANDIDATE_PRIVATE.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/**
 * Filtro optimista del proxy para la cuenta de candidato: sin access ni pista de sesión no tiene
 * sentido pintar el perfil. No autoriza nada (eso lo hace la API con hm_ca); evita un viaje inútil.
 */
export function candidateSignInRedirectFor(
  pathname: string,
  hasCookie: (name: string) => boolean,
): string | null {
  if (!isCandidatePrivatePath(pathname)) return null;
  if (hasCookie(CANDIDATE_ACCOUNT_COOKIES.access) || hasCookie(CANDIDATE_ACCOUNT_COOKIES.hint)) {
    return null;
  }
  return signInHref(pathname);
}

/** Iniciales para el botón de la cabecera (máx. 2, nunca vacías). */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts.slice(0, 1);
  const initials = letters
    .map((part) => Array.from(part ?? '')[0] ?? '')
    .join('')
    .toUpperCase();
  return initials === '' ? '?' : initials;
}
