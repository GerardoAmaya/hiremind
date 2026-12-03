import { z } from 'zod';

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
 * Errores: { error: ErrorCode, message } sin stack trace. Toda petición que cambia estado
 * exige un Origin permitido (CORS_ORIGINS) como defensa CSRF adicional.
 */

export const roleSchema = z.enum(['OWNER', 'RECRUITER']);
export type Role = z.infer<typeof roleSchema>;

export const localeSchema = z.enum(['es', 'en']);
export type Locale = z.infer<typeof localeSchema>;

// Normaliza antes de validar: " A@B.com " se acepta como "a@b.com".
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// 12+ caracteres; el tope evita DoS con Argon2 sobre entradas enormes.
export const passwordSchema = z.string().min(12).max(128);
const name = z.string().trim().min(1).max(100);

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
  }),
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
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
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const AUTH_COOKIES = { access: 'hm_at', refresh: 'hm_rt' } as const;
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
