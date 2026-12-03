import {
  BEHAVIORAL_MAX_RECONNECTS,
  BEHAVIORAL_MAX_SECONDS,
  type BehavioralRoundSummary,
  type RoundStatus,
} from '@hiremind/shared';
import type { Tx } from '../db/db.service.js';

export const BEHAVIORAL_MAX_MS = BEHAVIORAL_MAX_SECONDS * 1000;

/**
 * Una sesión ACTIVE que pasó el tope de la ronda más 5 minutos se da por perdida (el gateway se
 * cayó sin reportar): deja de sumar tiempo, aunque sigue contando como intento de conexión.
 */
export const ACTIVE_SESSION_STALE_MS = BEHAVIORAL_MAX_MS + 5 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Tiempo corrido de una sesión activa (acotado al tope de la ronda; 0 si quedó colgada). */
export function activeElapsedMs(redeemedAt: Date | null, now: Date): number {
  if (redeemedAt === null) return 0;
  const elapsed = Math.max(0, now.getTime() - redeemedAt.getTime());
  return elapsed > ACTIVE_SESSION_STALE_MS ? 0 : Math.min(elapsed, BEHAVIORAL_MAX_MS);
}

export interface RoundUsage {
  /** Milisegundos usados: sesiones terminadas + tiempo corrido de las activas. */
  usedMs: number;
  /** Sesiones que llegaron a conectarse (ENDED o ACTIVE). */
  sessionsUsed: number;
  /** Sesiones terminadas: si hay alguna, la siguiente es una reconexión. */
  endedSessions: number;
  /** Otras sesiones activas (sin contar `excludeSessionId`). */
  otherActive: number;
}

/** Uso de una ronda. `durationMs` de la ronda ya suma las sesiones terminadas. */
export async function roundUsage(
  tx: Tx,
  round: { id: string; durationMs: number },
  now: Date,
  excludeSessionId?: string,
): Promise<RoundUsage> {
  const sessions = await tx.voiceSession.findMany({
    where: { roundId: round.id, status: { in: ['ACTIVE', 'ENDED'] } },
    select: { id: true, status: true, redeemedAt: true },
  });
  let activeMs = 0;
  let otherActive = 0;
  for (const s of sessions) {
    if (s.status !== 'ACTIVE' || s.id === excludeSessionId) continue;
    otherActive += 1;
    activeMs += activeElapsedMs(s.redeemedAt, now);
  }
  return {
    usedMs: round.durationMs + activeMs,
    sessionsUsed: sessions.length,
    endedSessions: sessions.filter((s) => s.status === 'ENDED').length,
    otherActive,
  };
}

/**
 * Minutos de voz que la empresa usó en el día UTC: sesiones terminadas hoy más las activas. Todas
 * las rondas de voz (conductual y, en F6, defensa) comparten este presupuesto.
 */
export async function orgVoiceUsageMs(tx: Tx, now: Date): Promise<number> {
  const since = startOfUtcDay(now);
  const ended = await tx.voiceSession.aggregate({
    _sum: { durationMs: true },
    where: { status: 'ENDED', endedAt: { gte: since } },
  });
  const active = await tx.voiceSession.findMany({
    where: {
      status: 'ACTIVE',
      redeemedAt: { gte: new Date(now.getTime() - ACTIVE_SESSION_STALE_MS) },
    },
    select: { redeemedAt: true },
  });
  return (
    (ended._sum.durationMs ?? 0) +
    active.reduce((sum, s) => sum + activeElapsedMs(s.redeemedAt, now), 0)
  );
}

/** Reconexiones que le quedan a la ronda (sesiones permitidas: 1 + BEHAVIORAL_MAX_RECONNECTS). */
export function reconnectsLeft(status: RoundStatus, sessionsUsed: number): number {
  if (status !== 'PENDING' && status !== 'IN_PROGRESS') return 0;
  const used = Math.max(0, sessionsUsed - 1);
  return Math.max(0, BEHAVIORAL_MAX_RECONNECTS - used);
}

/** Resumen de la ronda conductual para el candidato (PENDING si aún no existe). */
export async function behavioralSummary(
  tx: Tx,
  interviewId: string,
): Promise<BehavioralRoundSummary> {
  const round = await tx.round.findUnique({
    where: { interviewId_type: { interviewId, type: 'BEHAVIORAL' } },
    select: { id: true, status: true },
  });
  if (round === null) return { status: 'PENDING', reconnectsLeft: BEHAVIORAL_MAX_RECONNECTS };
  const sessionsUsed = await tx.voiceSession.count({
    where: { roundId: round.id, status: { in: ['ACTIVE', 'ENDED'] } },
  });
  return { status: round.status, reconnectsLeft: reconnectsLeft(round.status, sessionsUsed) };
}

/**
 * Llave de R2 de la grabación de UNA sesión. La genera el servidor; el gateway solo puede subir
 * (y reportar) exactamente esta llave.
 */
export function recordingKeyFor(ids: {
  organizationId: string;
  interviewId: string;
  roundId: string;
  voiceSessionId: string;
}): string {
  const parts = [ids.organizationId, ids.interviewId, ids.roundId, ids.voiceSessionId];
  if (!parts.every((p) => UUID.test(p))) throw new Error('Invalid id for recording key');
  return `orgs/${ids.organizationId}/interviews/${ids.interviewId}/rounds/${ids.roundId}/${ids.voiceSessionId}.ogg`;
}
