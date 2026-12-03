import {
  authProvidersResponseSchema,
  googlePendingResponseSchema,
  invitationPreviewSchema,
  invitationResponseSchema,
  sessionResponseSchema,
  type AcceptInvitationRequest,
  type AuthProvidersResponse,
  type GoogleCompleteRequest,
  type GooglePendingResponse,
  type CreateInvitationRequest,
  type InvitationPreview,
  type InvitationResponse,
  type LoginRequest,
  type RegisterRequest,
  type SessionResponse,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

/** Endpoints de identidad (contrato F1). Rutas relativas a /api/v1. */
export function createAuthApi(client: ApiClient = apiClient) {
  return {
    register(body: RegisterRequest): Promise<SessionResponse> {
      return client.json('/auth/register', {
        body,
        schema: sessionResponseSchema,
        refreshOnUnauthorized: false,
      });
    },
    login(body: LoginRequest): Promise<SessionResponse> {
      return client.json('/auth/login', {
        body,
        schema: sessionResponseSchema,
        refreshOnUnauthorized: false,
      });
    },
    /** Intenta renovar la sesión con la cookie de refresh. */
    refresh(): Promise<SessionResponse> {
      return client.json('/auth/refresh', {
        method: 'POST',
        schema: sessionResponseSchema,
        refreshOnUnauthorized: false,
      });
    },
    logout(): Promise<void> {
      return client.send('/auth/logout', { method: 'POST', refreshOnUnauthorized: false });
    },
    me(signal?: AbortSignal): Promise<SessionResponse> {
      return client.json('/auth/me', { schema: sessionResponseSchema, signal });
    },
    createInvitation(orgId: string, body: CreateInvitationRequest): Promise<InvitationResponse> {
      return client.json(`/orgs/${encodeURIComponent(orgId)}/invitations`, {
        body,
        schema: invitationResponseSchema,
      });
    },
    previewInvitation(token: string, signal?: AbortSignal): Promise<InvitationPreview> {
      return client.json(`/invitations/${encodeURIComponent(token)}`, {
        schema: invitationPreviewSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    acceptInvitation(body: AcceptInvitationRequest): Promise<SessionResponse> {
      return client.json('/invitations/accept', {
        body,
        schema: sessionResponseSchema,
        refreshOnUnauthorized: false,
      });
    },
    /** Proveedores de entrada disponibles (el botón de Google se oculta si no está configurado). */
    providers(signal?: AbortSignal): Promise<AuthProvidersResponse> {
      return client.json('/auth/providers', {
        schema: authProvidersResponseSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    /** Perfil de Google verificado que espera nombrar su organización (cookie hm_gp). */
    googlePending(signal?: AbortSignal): Promise<GooglePendingResponse> {
      return client.json('/auth/google/pending', {
        schema: googlePendingResponseSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    googleComplete(body: GoogleCompleteRequest): Promise<SessionResponse> {
      return client.json('/auth/google/complete', {
        body,
        schema: sessionResponseSchema,
        refreshOnUnauthorized: false,
      });
    },
  };
}

export const authApi = createAuthApi();
