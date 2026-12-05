import { z } from 'zod';
import { LOCALE_VALUES } from './enum-values.js';

/**
 * Contrato de identidad (F1) entre apps/api y apps/web.
 *
 * Transporte: la web llama a `/api/v1/...` en su propio origen y Next reescribe hacia la API.
 * Así las cookies son de primera parte (SameSite=Lax) aunque la API viva en otro dominio.
 *
 * Cookies (las pone y borra solo la API; el cliente nunca ve los tokens):
 * - `hm_at`: access token JWT, httpOnly, Secure en prod, SameSite=Lax, Path=/, 15 min.
 * - `hm_rt`: refresh token opaco, httpOnly, Secure en prod, SameSite=Lax, Path=/api/v1/auth, 7 días.
 *
 * Rutas (prefijo /v1, la web las ve bajo /api/v1):
 * - POST /v1/auth/register            body registerRequest  -> 201 sessionResponse
 * - POST /v1/auth/login               body loginRequest     -> 200 sessionResponse | 401 invalid_credentials
 * - POST /v1/auth/refresh             (cookie hm_rt)        -> 200 sessionResponse | 401 (reuso: revoca la familia)
 * - POST /v1/auth/logout              (cookies)             -> 204
 * - GET  /v1/auth/me                  (cookie hm_at)        -> 200 sessionResponse | 401
 * - POST /v1/orgs/:orgId/invitations  body createInvitationRequest (solo OWNER) -> 201 invitationResponse
 * - GET  /v1/invitations/:token       -> 200 invitationPreview | 404
 * - POST /v1/invitations/accept       body acceptInvitationRequest -> 200 sessionResponse
 *
 * Entrada con Google (F2.5, OpenID Connect con código + PKCE). Navegación completa, no fetch:
 * - GET  /v1/auth/providers           -> 200 authProvidersResponse (google: false si no hay credenciales)
 * - GET  /v1/auth/google/start?intent=login|register|invite&invite=<token>&returnTo=</app...>
 *                                     -> 302 a Google; cookie `hm_oa` (state, nonce, PKCE; 10 min)
 * - GET  /v1/auth/google/callback     -> 302 a returnTo|/app (sesión), /register/google (cuenta nueva,
 *                                        cookie `hm_gp` 15 min) o /login?error=<googleErrorCode>
 * - GET  /v1/auth/google/pending      (cookie hm_gp) -> 200 googlePendingResponse | 401
 * - POST /v1/auth/google/complete     body googleCompleteRequest (cookie hm_gp) -> 201 sessionResponse
 *
 * Errores: { error: ErrorCode, message } sin stack trace. Toda petición que cambia estado
 * exige un Origin permitido (CORS_ORIGINS) como defensa CSRF adicional.
 */

export const roleSchema = z.enum(['OWNER', 'RECRUITER']);
export type Role = z.infer<typeof roleSchema>;

export const localeSchema = z.enum(LOCALE_VALUES);
export type Locale = z.infer<typeof localeSchema>;

// Normaliza antes de validar: " A@B.com " se acepta como "a@b.com".
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
const email = emailSchema;
// 12+ caracteres; el tope evita DoS con Argon2 sobre entradas enormes.
export const passwordSchema = z.string().min(12).max(128);
export const personNameSchema = z.string().trim().min(1).max(100);
const name = personNameSchema;

export const registerRequestSchema = z.strictObject({
  email,
  password: passwordSchema,
  name,
  organizationName: z.string().trim().min(2).max(100),
  locale: localeSchema.default('es'),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const createInvitationRequestSchema = z.strictObject({
  email,
  role: roleSchema,
});
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>;

export const acceptInvitationRequestSchema = z.strictObject({
  token: z.string().min(32).max(128),
  name,
  password: passwordSchema,
});
export type AcceptInvitationRequest = z.infer<typeof acceptInvitationRequestSchema>;

export const sessionResponseSchema = z.object({
  user: z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    locale: localeSchema,
    // F8 (aditivo): admin de la plataforma. Solo para mostrar la entrada a /admin; la API lo
    // vuelve a verificar en la base en cada ruta del panel. Ausente = false.
    isPlatformAdmin: z.boolean().optional(),
  }),
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    // F8 (aditivo): empresa suspendida por la plataforma (sus rutas responden 403 org_suspended).
    // Ausente = ACTIVE.
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    // F8 (aditivo): empresa demo efímera y cuándo vence. Ausente o null = empresa normal.
    demo: z.object({ expiresAt: z.iso.datetime() }).nullable().optional(),
  }),
  role: roleSchema,
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

export const invitationResponseSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  role: roleSchema,
  expiresAt: z.iso.datetime(),
  // Solo fuera de producción (el token viaja por correo): permite probar el flujo sin abrir Mailpit.
  devOnlyToken: z.string().optional(),
});
export type InvitationResponse = z.infer<typeof invitationResponseSchema>;

export const invitationPreviewSchema = z.object({
  email: z.string(),
  role: roleSchema,
  organizationName: z.string(),
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

export const errorCodeSchema = z.enum([
  'bad_request',
  'invalid_credentials',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'internal',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorResponseSchema = z.object({ error: errorCodeSchema, message: z.string() });

/**
 * F8 · Códigos de la plataforma (van aparte, como los de IA de F2, para no romper la UI que
 * traduce ErrorCode exhaustivamente):
 * - 403 `org_suspended`: la empresa de la sesión está suspendida por la plataforma.
 * - 429 `interview_quota_exceeded`: se alcanzó la cuota de entrevistas por día de la empresa.
 * - 429 `ai_budget_exceeded`: la empresa llegó al 100 % de su tope mensual de IA.
 * - 429 `demo_quota_exceeded`: demos por IP y día agotadas.
 * - 503 `demo_capacity_reached`: tope global diario de demos alcanzado.
 * - 403 `demo_feature_disabled`: acción bloqueada dentro de una demo (correo externo, GitHub...).
 * - 409 `demo_live_round_used`: el visitante ya usó su única ronda en vivo.
 * - 400 `captcha_failed`: token anti-abuso (Turnstile) ausente o inválido.
 * - 403 `account_suspended`: la cuenta fue suspendida por la plataforma (login con contraseña o al
 *   aceptar una invitación con una cuenta existente; con la contraseña ya verificada).
 */
export const platformErrorCodeSchema = z.enum([
  'org_suspended',
  'interview_quota_exceeded',
  'ai_budget_exceeded',
  'demo_quota_exceeded',
  'demo_capacity_reached',
  'demo_feature_disabled',
  'demo_live_round_used',
  'captcha_failed',
  'account_suspended',
]);
export type PlatformErrorCode = z.infer<typeof platformErrorCodeSchema>;
export const platformErrorResponseSchema = z.object({
  error: platformErrorCodeSchema,
  message: z.string(),
});
export type PlatformErrorResponse = z.infer<typeof platformErrorResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const AUTH_COOKIES = { access: 'hm_at', refresh: 'hm_rt' } as const;

// ---------- Entrada con Google (F2.5) ----------

/** `hm_oa`: transacción OIDC en curso. `hm_gp`: perfil de Google verificado pendiente de empresa. */
export const GOOGLE_COOKIES = { oauth: 'hm_oa', pending: 'hm_gp' } as const;
export const GOOGLE_OAUTH_TTL_SECONDS = 10 * 60;
export const GOOGLE_PENDING_TTL_SECONDS = 15 * 60;

export const googleIntentSchema = z.enum(['login', 'register', 'invite']);
export type GoogleIntent = z.infer<typeof googleIntentSchema>;

/** Códigos que la API pone en /login?error=... cuando la entrada con Google no termina. */
export const googleErrorCodeSchema = z.enum([
  'google_state',
  'google_failed',
  'google_unverified',
  'google_cancelled',
  'google_disabled',
  // Invitación vencida, ya usada o para otro correo.
  'google_invite',
  // F8 · Personas: la cuenta vinculada está suspendida por la plataforma.
  'google_suspended',
]);
export type GoogleErrorCode = z.infer<typeof googleErrorCodeSchema>;

/** Devuelve el código si es uno conocido; cualquier otro valor de la URL se ignora. */
export function parseGoogleErrorCode(value: unknown): GoogleErrorCode | null {
  const parsed = googleErrorCodeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const RETURN_TO_DEFAULT = '/app';
// Lista blanca de caracteres de una ruta relativa: sin esquema (':'), sin barras invertidas ni controles.
const RETURN_TO_CHARS = /^[A-Za-z0-9\-._~/?#&=%+]*$/;

/**
 * `returnTo` tras entrar con Google: solo rutas relativas dentro de /app. Rechaza `//host`,
 * barras invertidas, esquemas y caracteres de control (anti open redirect). null = no válida.
 */
export function sanitizeReturnTo(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return null;
  if (!RETURN_TO_CHARS.test(value)) return null;
  if (!/^\/app(?:[/?#]|$)/.test(value)) return null;
  if (value.includes('//')) return null;
  return value;
}

export const authProvidersResponseSchema = z.object({ google: z.boolean() });
export type AuthProvidersResponse = z.infer<typeof authProvidersResponseSchema>;

export const googlePendingResponseSchema = z.object({ email: z.string(), name: z.string() });
export type GooglePendingResponse = z.infer<typeof googlePendingResponseSchema>;

export const googleCompleteRequestSchema = z.strictObject({
  organizationName: registerRequestSchema.shape.organizationName,
  locale: localeSchema.default('es'),
});
export type GoogleCompleteRequest = z.infer<typeof googleCompleteRequestSchema>;
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
