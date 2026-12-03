import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { VOICE_TICKET_TTL_SECONDS, type ApiEnv } from '@hiremind/shared';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { hashToken } from '../auth/token.service.js';
import { API_ENV } from '../config.js';

const ISSUER = 'hiremind-api';
export const VOICE_TICKET_AUDIENCE = 'hiremind-voice';
export const VOICE_TICKET_PURPOSE = 'voice_ticket';

/**
 * Llave propia de los tickets, derivada del secreto interno: un ticket nunca sirve como access
 * token ni como sesión del candidato (otra llave, otra audiencia y un claim de propósito).
 */
export function voiceTicketKey(internalSecret: string): Uint8Array {
  return createHmac('sha256', internalSecret).update('hiremind/voice-ticket/v1').digest();
}

const claimsSchema = z.object({
  jti: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
  pur: z.literal(VOICE_TICKET_PURPOSE),
  vsid: z.uuid(),
  org: z.uuid(),
  iid: z.uuid(),
});

export interface VoiceTicketClaims {
  jti: string;
  voiceSessionId: string;
  organizationId: string;
  interviewId: string;
}

export interface IssuedTicket {
  ticket: string;
  /** SHA-256 del jti: lo único que se guarda en VoiceSession. */
  ticketHash: string;
  expiresAt: Date;
}

/** Ticket de voz: JWT HS256 de 60 s y un solo uso (el canje compara el hash del jti). */
@Injectable()
export class VoiceTicketService {
  private readonly key: Uint8Array;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.key = voiceTicketKey(env.INTERNAL_API_SECRET);
  }

  /** jti aleatorio y su hash, antes de crear la sesión (el hash va en la fila). */
  newJti(): { jti: string; ticketHash: string } {
    const jti = randomBytes(32).toString('base64url');
    return { jti, ticketHash: hashToken(jti) };
  }

  async sign(claims: VoiceTicketClaims, now = new Date()): Promise<IssuedTicket> {
    const issuedAt = Math.floor(now.getTime() / 1000);
    const expiresAt = new Date((issuedAt + VOICE_TICKET_TTL_SECONDS) * 1000);
    const ticket = await new SignJWT({
      pur: VOICE_TICKET_PURPOSE,
      vsid: claims.voiceSessionId,
      org: claims.organizationId,
      iid: claims.interviewId,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setJti(claims.jti)
      .setIssuer(ISSUER)
      .setAudience(VOICE_TICKET_AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + VOICE_TICKET_TTL_SECONDS)
      .sign(this.key);
    return { ticket, ticketHash: hashToken(claims.jti), expiresAt };
  }

  /** Firma, algoritmo, emisor, audiencia, propósito y vencimiento; luego los claims con Zod. */
  async verify(ticket: string): Promise<VoiceTicketClaims | null> {
    try {
      const { payload } = await jwtVerify(ticket, this.key, {
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: VOICE_TICKET_AUDIENCE,
        requiredClaims: ['exp', 'iat', 'jti'],
        maxTokenAge: `${String(VOICE_TICKET_TTL_SECONDS)}s`,
      });
      const claims = claimsSchema.safeParse(payload);
      if (!claims.success) return null;
      return {
        jti: claims.data.jti,
        voiceSessionId: claims.data.vsid,
        organizationId: claims.data.org,
        interviewId: claims.data.iid,
      };
    } catch {
      return null;
    }
  }
}
