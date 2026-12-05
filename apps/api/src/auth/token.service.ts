import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CANDIDATE_ACCESS_TTL_SECONDS,
  type ApiEnv,
} from '@hiremind/shared';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { API_ENV } from '../config.js';

const ISSUER = 'hiremind-api';
const AUDIENCE = 'hiremind';
// Audiencia propia: un token de candidato nunca sirve como access token de empresa, ni al revés.
const CANDIDATE_AUDIENCE = 'hiremind-candidate';
// Cuentas de candidato: otra audiencia más. Ni el access token de empresa ni la sesión de
// entrevista (hm_cs) sirven aquí, y este token no sirve en ninguno de esos reinos.
const CANDIDATE_ACCOUNT_AUDIENCE = 'hiremind-candidate-account';

/**
 * Tokens de un solo propósito (cookies de la entrada con Google). Cada propósito tiene su propia
 * audiencia y un claim `pur`: nunca se confunden con un access token ni entre sí.
 */
// F4.6: github_install = cookie de estado de la instalación de la GitHub App (empresa + usuario).
// candidate_google_oauth = transacción OIDC de la entrada con Google de una cuenta de candidato.
export type PurposeToken =
  'google_oauth' | 'google_pending' | 'github_install' | 'candidate_google_oauth';
const purposeAudience = (purpose: PurposeToken) => `hiremind-${purpose}`;

const accessClaimsSchema = z.object({ sub: z.uuid(), org: z.uuid() });
// `knd` explícito: aunque alguien reutilizara la audiencia, el tipo de sujeto no se confunde.
const candidateAccountClaimsSchema = z.object({ sub: z.uuid(), knd: z.literal('candidate') });
const candidateClaimsSchema = z.object({
  sub: z.uuid(),
  org: z.uuid(),
  lh: z.string().regex(/^[0-9a-f]{16}$/),
});

/** Sesión del candidato: UNA entrevista, ligada al magic link vigente (prefijo de su hash). */
export interface CandidateClaims {
  interviewId: string;
  orgId: string;
  /** Prefijo del SHA-256 del link con el que entró: si el link se reenvía, la sesión muere. */
  linkHashPrefix: string;
}

export function linkHashPrefix(magicLinkHash: string): string {
  return magicLinkHash.slice(0, 16);
}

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

  /** Access token de una cuenta de candidato (cookie hm_ca, 15 min). */
  signCandidateAccount(accountId: string): Promise<string> {
    return new SignJWT({ knd: 'candidate' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(accountId)
      .setIssuer(ISSUER)
      .setAudience(CANDIDATE_ACCOUNT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${String(CANDIDATE_ACCESS_TTL_SECONDS)}s`)
      .sign(this.key);
  }

  /** Devuelve el id de la cuenta si firma, audiencia, emisor, expiración y claims son válidos. */
  async verifyCandidateAccount(token: string): Promise<string | null> {
    if (token.length > 4096) return null;
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: CANDIDATE_ACCOUNT_AUDIENCE,
      });
      const claims = candidateAccountClaimsSchema.safeParse(payload);
      return claims.success ? claims.data.sub : null;
    } catch {
      return null;
    }
  }

  signCandidate(claims: CandidateClaims, expiresAt: Date): Promise<string> {
    return new SignJWT({ org: claims.orgId, lh: claims.linkHashPrefix })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.interviewId)
      .setIssuer(ISSUER)
      .setAudience(CANDIDATE_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.key);
  }

  async verifyCandidate(token: string): Promise<CandidateClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: CANDIDATE_AUDIENCE,
      });
      const claims = candidateClaimsSchema.safeParse(payload);
      return claims.success
        ? { interviewId: claims.data.sub, orgId: claims.data.org, linkHashPrefix: claims.data.lh }
        : null;
    } catch {
      return null;
    }
  }

  signPurpose(
    purpose: PurposeToken,
    claims: Record<string, string>,
    ttlSeconds: number,
  ): Promise<string> {
    return new SignJWT({ ...claims, pur: purpose })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(purposeAudience(purpose))
      .setIssuedAt()
      .setExpirationTime(`${String(ttlSeconds)}s`)
      .sign(this.key);
  }

  /** Verifica firma, audiencia, propósito y expiración; luego valida los claims con Zod. */
  async verifyPurpose<S extends z.ZodType>(
    purpose: PurposeToken,
    token: string | undefined,
    schema: S,
  ): Promise<z.infer<S> | null> {
    if (token === undefined || token.length > 4096) return null;
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: purposeAudience(purpose),
      });
      if (payload.pur !== purpose) return null;
      const claims = schema.safeParse(payload);
      return claims.success ? claims.data : null;
    } catch {
      return null;
    }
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
