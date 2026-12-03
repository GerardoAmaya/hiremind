import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ACCESS_TOKEN_TTL_SECONDS, type ApiEnv } from '@hiremind/shared';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { API_ENV } from '../config.js';

const ISSUER = 'hiremind-api';
const AUDIENCE = 'hiremind';

const accessClaimsSchema = z.object({ sub: z.uuid(), org: z.uuid() });

export interface AccessClaims {
  userId: string;
  orgId: string;
}

/** Token opaco: 32 bytes aleatorios en base64url (43 caracteres). */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/** En la base solo se guarda el SHA-256: un volcado de la tabla no sirve para iniciar sesión. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Formato válido de un token opaco antes de buscarlo (evita consultas con basura). */
export const opaqueTokenSchema = z
  .string()
  .min(32)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

@Injectable()
export class TokenService {
  private readonly key: Uint8Array;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.key = new TextEncoder().encode(env.JWT_SECRET);
  }

  signAccess(claims: AccessClaims): Promise<string> {
    return new SignJWT({ org: claims.orgId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${String(ACCESS_TOKEN_TTL_SECONDS)}s`)
      .sign(this.key);
  }

  /** Devuelve los claims si la firma, el algoritmo, el emisor, la audiencia y la expiración son válidos. */
  async verifyAccess(token: string): Promise<AccessClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      const claims = accessClaimsSchema.safeParse(payload);
      return claims.success ? { userId: claims.data.sub, orgId: claims.data.org } : null;
    } catch {
      return null;
    }
  }
}
