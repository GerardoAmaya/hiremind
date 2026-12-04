import { AUTH_COOKIES, sessionResponseSchema } from '@hiremind/shared';

/**
 * Resultado del filtro de servidor de /admin:
 * - `not_found`: no hay sesión o la sesión no es de un admin de la plataforma (404, sin revelar
 *   que el panel existe).
 * - `allow`: la API confirmó `isPlatformAdmin`.
 * - `defer`: no se pudo decidir en el servidor (access token vencido, API caída); la carcasa del
 *   cliente renueva la sesión y vuelve a comprobar. La autorización real siempre la hace la API.
 */
export type AdminGuardDecision = 'not_found' | 'allow' | 'defer';

export interface AdminGuardInput {
  readonly hasCookie: (name: string) => boolean;
  /** GET /v1/auth/me con la cookie reenviada: estado HTTP y cuerpo, o null si falló la red. */
  readonly fetchMe: () => Promise<{ status: number; body: unknown } | null>;
}

export async function decideAdminAccess(input: AdminGuardInput): Promise<AdminGuardDecision> {
  if (!input.hasCookie(AUTH_COOKIES.access) && !input.hasCookie(AUTH_COOKIES.refresh)) {
    return 'not_found';
  }
  // Solo refresh: el access ya venció; el servidor no rota tokens, decide el cliente.
  if (!input.hasCookie(AUTH_COOKIES.access)) return 'defer';
  let result: { status: number; body: unknown } | null;
  try {
    result = await input.fetchMe();
  } catch {
    result = null;
  }
  if (!result) return 'defer';
  if (result.status === 401) return 'defer';
  if (result.status !== 200) return result.status >= 500 ? 'defer' : 'not_found';
  const parsed = sessionResponseSchema.safeParse(result.body);
  if (!parsed.success) return 'defer';
  return parsed.data.user.isPlatformAdmin === true ? 'allow' : 'not_found';
}
