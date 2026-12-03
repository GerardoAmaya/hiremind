import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { GOOGLE_JWKS_URL } from '../auth/google/google-oidc.client.js';
import { API_ENV } from '../config.js';

const GOOGLE_OIDC_ISSUER = 'https://accounts.google.com';
const JWKS_TIMEOUT_MS = 5_000;

const claimsSchema = z.object({
  email: z.string().max(254),
  email_verified: z.literal(true),
});

/**
 * Verifica el token OIDC que Cloud Tasks manda en `Authorization: Bearer`: firma RS256 de Google,
 * emisor de Google, audiencia = URL pública de la API, no vencido, y emitido para la cuenta de
 * servicio configurada (email exacto y verificado). Función pura para probarla con un JWKS local.
 */
export async function verifyCloudTasksToken(
  token: string,
  options: { audience: string; serviceAccountEmail: string; jwks: JWTVerifyGetKey },
): Promise<boolean> {
  if (token.length > 4096) return false;
  try {
    const { payload } = await jwtVerify(token, options.jwks, {
      algorithms: ['RS256'],
      issuer: GOOGLE_OIDC_ISSUER,
      audience: options.audience,
      clockTolerance: 30,
      requiredClaims: ['exp', 'iat'],
    });
    const claims = claimsSchema.safeParse(payload);
    return claims.success && claims.data.email === options.serviceAccountEmail;
  } catch {
    return false;
  }
}

/** Verificador detrás de una interfaz: los tests e2e inyectan uno sin red. */
export abstract class CloudTasksTokenVerifier {
  abstract verify(token: string): Promise<boolean>;
}

@Injectable()
export class GoogleCloudTasksTokenVerifier extends CloudTasksTokenVerifier {
  private jwks: JWTVerifyGetKey | undefined;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
    super();
  }

  verify(token: string): Promise<boolean> {
    const audience = this.env.API_PUBLIC_URL;
    const serviceAccountEmail = this.env.CLOUD_TASKS_SA_EMAIL;
    if (audience === undefined || serviceAccountEmail === undefined) return Promise.resolve(false);
    this.jwks ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL), {
      timeoutDuration: JWKS_TIMEOUT_MS,
    });
    return verifyCloudTasksToken(token, { audience, serviceAccountEmail, jwks: this.jwks });
  }
}
