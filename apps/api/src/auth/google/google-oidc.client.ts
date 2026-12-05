import { timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { API_ENV } from '../../config.js';

// URLs fijas de Google: nunca se arma una URL con datos del usuario (anti-SSRF).
export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const EXCHANGE_TIMEOUT_MS = 8_000;

/** Fallo controlado de Google (red, respuesta inválida o token rechazado). Sin datos sensibles. */
export class GoogleOidcError extends Error {
  constructor(readonly reason: string) {
    super(`Google OIDC failed: ${reason}`);
    this.name = 'GoogleOidcError';
  }
}

/** Datos del id_token ya verificado (firma, emisor, audiencia, expiración y nonce). */
export interface GoogleIdentity {
  sub: string;
  email: string;
  /** true solo si Google lo marca literalmente como verificado. */
  emailVerified: boolean;
  name?: string | undefined;
  locale?: string | undefined;
  /**
   * Claim `picture` tal cual (texto sin validar como URL): quien lo use debe pasarlo por su lista
   * blanca (ver safeGooglePictureUrl en las cuentas de candidato). Nunca se visita aquí.
   */
  picture?: string | undefined;
}

/**
 * Cliente OIDC de Google detrás de una interfaz: la implementación real habla con Google y los
 * tests inyectan un doble sin red.
 */
export abstract class GoogleOidcClient {
  /** Canjea el código de autorización (con el verificador PKCE) por el id_token. */
  abstract exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ idToken: string }>;
  /** Verifica el id_token y devuelve sus claims validados, o lanza GoogleOidcError. */
  abstract verifyIdToken(idToken: string, expectedNonce: string): Promise<GoogleIdentity>;
}

const tokenResponseSchema = z.object({ id_token: z.string().min(20).max(8192) });

// Los claims que usamos, validados con Zod (Google agrega otros que se ignoran).
const idTokenClaimsSchema = z.object({
  sub: z.string().regex(/^[A-Za-z0-9._-]{1,255}$/),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  email_verified: z.unknown().optional(),
  nonce: z.string().min(16).max(128),
  azp: z.string().optional(),
  name: z.string().trim().min(1).max(100).optional().catch(undefined),
  locale: z.string().max(35).optional().catch(undefined),
  picture: z.string().max(4096).optional().catch(undefined),
});

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Verificación del id_token, separada de la red para probarla con un JWKS local:
 * RS256, emisor de Google, audiencia = nuestro client id, no expirado, nonce exacto y,
 * si viene, `azp` = nuestro client id.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  options: { clientId: string; expectedNonce: string; jwks: JWTVerifyGetKey },
): Promise<GoogleIdentity> {
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(idToken, options.jwks, {
      algorithms: ['RS256'],
      issuer: GOOGLE_ISSUERS,
      audience: options.clientId,
      clockTolerance: 30,
      requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
    }));
  } catch {
    throw new GoogleOidcError('invalid_id_token');
  }
  const claims = idTokenClaimsSchema.safeParse(payload);
  if (!claims.success) throw new GoogleOidcError('invalid_claims');
  if (!safeEqual(claims.data.nonce, options.expectedNonce)) {
    throw new GoogleOidcError('nonce_mismatch');
  }
  if (claims.data.azp !== undefined && claims.data.azp !== options.clientId) {
    throw new GoogleOidcError('azp_mismatch');
  }
  return {
    sub: claims.data.sub,
    email: claims.data.email,
    emailVerified: claims.data.email_verified === true,
    name: claims.data.name,
    locale: claims.data.locale,
    picture: claims.data.picture,
  };
}

/** Implementación real: canje en el endpoint fijo de Google y JWKS remoto con caché de jose. */
@Injectable()
export class HttpGoogleOidcClient extends GoogleOidcClient {
  private jwks: JWTVerifyGetKey | undefined;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
    super();
  }

  private credentials(): { clientId: string; clientSecret: string } {
    const clientId = this.env.GOOGLE_CLIENT_ID;
    const clientSecret = this.env.GOOGLE_CLIENT_SECRET;
    if (clientId === undefined || clientSecret === undefined) {
      throw new GoogleOidcError('not_configured');
    }
    return { clientId, clientSecret };
  }

  async exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ idToken: string }> {
    const { clientId, clientSecret } = this.credentials();
    let response: Response;
    try {
      response = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: params.code,
          code_verifier: params.codeVerifier,
          redirect_uri: params.redirectUri,
          client_id: clientId,
          client_secret: clientSecret,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
      });
    } catch {
      throw new GoogleOidcError('token_request_failed');
    }
    // El cuerpo de error de Google no se registra: puede traer datos del intercambio.
    if (!response.ok) throw new GoogleOidcError(`token_status_${String(response.status)}`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new GoogleOidcError('token_response_not_json');
    }
    const parsed = tokenResponseSchema.safeParse(body);
    if (!parsed.success) throw new GoogleOidcError('token_response_invalid');
    return { idToken: parsed.data.id_token };
  }

  verifyIdToken(idToken: string, expectedNonce: string): Promise<GoogleIdentity> {
    const { clientId } = this.credentials();
    this.jwks ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL), {
      timeoutDuration: EXCHANGE_TIMEOUT_MS,
    });
    return verifyGoogleIdToken(idToken, { clientId, expectedNonce, jwks: this.jwks });
  }
}
