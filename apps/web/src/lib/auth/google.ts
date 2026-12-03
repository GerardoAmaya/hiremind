import {
  authProvidersResponseSchema,
  parseGoogleErrorCode,
  sanitizeReturnTo,
  type GoogleErrorCode,
  type GoogleIntent,
} from '@hiremind/shared';

/** Inicio del flujo en la API (mismo origen, vía el rewrite /api). */
export const GOOGLE_START_PATH = '/api/v1/auth/google/start';

/**
 * URL del enlace "Continuar con Google". Es navegación completa (no fetch): la API responde con
 * un 302 hacia Google y pone la cookie de la transacción OIDC.
 */
export function googleStartHref(options: {
  intent: GoogleIntent;
  invite?: string | undefined;
  returnTo?: string | undefined;
}): string {
  const params = new URLSearchParams({ intent: options.intent });
  if (options.intent === 'invite' && options.invite) params.set('invite', options.invite);
  // Solo se reenvía un destino dentro de /app; la API vuelve a validarlo.
  const returnTo = sanitizeReturnTo(options.returnTo);
  if (returnTo !== null && returnTo !== '/app') params.set('returnTo', returnTo);
  return `${GOOGLE_START_PATH}?${params.toString()}`;
}

/** El botón solo se muestra si la API confirma que Google está configurado. */
export function isGoogleEnabled(response: unknown): boolean {
  const parsed = authProvidersResponseSchema.safeParse(response);
  return parsed.success && parsed.data.google;
}

/** Clave de traducción (namespace `google.errors`) del `?error=` del login, o null si no aplica. */
export function googleErrorKey(value: string | string[] | undefined): GoogleErrorCode | null {
  return parseGoogleErrorCode(Array.isArray(value) ? value[0] : value);
}
