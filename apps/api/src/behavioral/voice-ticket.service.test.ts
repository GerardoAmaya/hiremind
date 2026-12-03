import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { hashToken } from '../auth/token.service.js';
import { testEnv } from '../test/test-app.js';
import {
  VOICE_TICKET_AUDIENCE,
  voiceTicketKey,
  VoiceTicketService,
} from './voice-ticket.service.js';

const env = testEnv();
const service = new VoiceTicketService(env);
const claims = {
  voiceSessionId: randomUUID(),
  organizationId: randomUUID(),
  interviewId: randomUUID(),
};

describe('VoiceTicketService', () => {
  it('round-trips the claims and stores only the jti hash', async () => {
    const { jti, ticketHash } = service.newJti();
    const issued = await service.sign({ ...claims, jti });
    expect(issued.ticketHash).toBe(ticketHash);
    expect(ticketHash).toBe(hashToken(jti));
    expect(issued.ticket.length).toBeGreaterThanOrEqual(32);
    await expect(service.verify(issued.ticket)).resolves.toEqual({ ...claims, jti });
  });

  it('rejects an expired ticket', async () => {
    const { jti } = service.newJti();
    const past = new Date(Date.now() - 2 * 60_000);
    const issued = await service.sign({ ...claims, jti }, past);
    await expect(service.verify(issued.ticket)).resolves.toBeNull();
  });

  it('rejects tickets with another purpose, audience or key, and other token types', async () => {
    const { jti } = service.newJti();
    const sign = (payload: Record<string, unknown>, aud: string, key: Uint8Array) =>
      new SignJWT({
        vsid: claims.voiceSessionId,
        org: claims.organizationId,
        iid: claims.interviewId,
        ...payload,
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setJti(jti)
        .setIssuer('hiremind-api')
        .setAudience(aud)
        .setIssuedAt()
        .setExpirationTime('60s')
        .sign(key);
    const key = voiceTicketKey(env.INTERNAL_API_SECRET);
    const jwtKey = new TextEncoder().encode(env.JWT_SECRET);
    for (const token of [
      await sign({ pur: 'google_oauth' }, VOICE_TICKET_AUDIENCE, key),
      await sign({}, VOICE_TICKET_AUDIENCE, key),
      await sign({ pur: 'voice_ticket' }, 'hiremind', key),
      await sign({ pur: 'voice_ticket' }, VOICE_TICKET_AUDIENCE, jwtKey),
      'not-a-jwt',
    ]) {
      await expect(service.verify(token)).resolves.toBeNull();
    }
  });

  it('derives a key distinct from the raw secrets', () => {
    const key = Buffer.from(voiceTicketKey(env.INTERNAL_API_SECRET)).toString('utf8');
    expect(key).not.toBe(env.INTERNAL_API_SECRET);
    expect(key).not.toBe(env.JWT_SECRET);
  });
});
