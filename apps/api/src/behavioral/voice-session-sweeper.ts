import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  VOICE_MAX_SESSION_SECONDS_CAP,
  VOICE_TICKET_TTL_SECONDS,
  type ApiEnv,
} from '@hiremind/shared';
import { z } from 'zod';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { BehavioralService } from './behavioral.service.js';

export const VOICE_SWEEP_JOB = 'voice_session_sweep';
/** Ruta de Cloud Scheduler: POST /internal/v1/jobs/sweep-voice-sessions (token OIDC). */
export const VOICE_SWEEP_ROUTE = 'sweep-voice-sessions';

/** Un ticket ISSUED vence a los 60 s; pasado esto más el margen ya nadie lo puede canjear. */
export const ISSUED_SESSION_EXPIRY_MS = VOICE_TICKET_TTL_SECONDS * 1000 + 5 * 60_000;
/**
 * El gateway corta toda sesión al llegar a VOICE_MAX_SESSION_SECONDS (como mucho el tope del
 * esquema) y reporta `complete` enseguida. Pasado ese tope más el margen, una sesión ACTIVE es de
 * un gateway caído. El margen deja llegar un `complete` tardío (subida de la grabación).
 */
export const ACTIVE_SESSION_EXPIRY_MS = VOICE_MAX_SESSION_SECONDS_CAP * 1000 + 5 * 60_000;

/** Topes por corrida: el resto queda para la siguiente (cada 10 minutos). */
export const SWEEP_MAX_ORGS = 50;
export const SWEEP_MAX_SESSIONS = 200;
/** Intervalo del temporizador local (en producción lo dispara Cloud Scheduler). */
export const LOCAL_SWEEP_INTERVAL_MS = 10 * 60_000;

/** Cloud Scheduler manda `{}`; sin cuerpo también vale. Nada más se acepta. */
const sweepPayloadSchema = z.strictObject({}).optional();

export interface SweepResult {
  organizations: number;
  expiredTickets: number;
  closedSessions: number;
  failed: number;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

/**
 * Barrido de sesiones de voz colgadas (F3). Idempotente y acotado por corrida:
 * - ISSUED con el ticket vencido: se borran, como hace `issueTicket` con los no canjeados. No se
 *   pasan a ENDED porque las sesiones ENDED cuentan como intento de conexión y le quitarían una
 *   reconexión al candidato por un ticket que nunca usó.
 * - ACTIVE pasado el tope: se cierran como `disconnected` con el mismo núcleo que `complete`, que
 *   recalcula la ronda (y encola la evaluación si se cierra).
 * Las empresas se listan con la única consulta permitida entre empresas (`app.voice_sweep_scan`);
 * cada cierre va en una transacción con esa empresa en contexto (RLS).
 */
@Injectable()
export class VoiceSessionSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('VoiceSweep');
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<SweepResult> | undefined;

  constructor(
    private readonly db: DbService,
    private readonly behavioral: BehavioralService,
    private readonly queue: JobQueue,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  onModuleInit(): void {
    this.queue.register<z.infer<typeof sweepPayloadSchema>>({
      name: VOICE_SWEEP_JOB,
      route: VOICE_SWEEP_ROUTE,
      schema: sweepPayloadSchema,
      // Sin reintentos: la siguiente corrida (10 min) recoge lo que falte.
      attempts: 1,
      handle: async () => {
        await this.sweep();
      },
      isRetryable: () => false,
      onFailure: () => Promise.resolve(),
    });
    // Local (cola en proceso): no hay Cloud Scheduler, así que corre con un temporizador. En los
    // tests no (se llama a sweep() directamente).
    if (!this.queue.dispatchesOverHttp && this.env.NODE_ENV === 'development') {
      this.timer = setInterval(() => {
        void this.sweep().catch((error: unknown) => {
          this.logger.warn(`Voice session sweep failed (${errorName(error)})`);
        });
      }, LOCAL_SWEEP_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  /** Una corrida a la vez por proceso: si ya hay una en curso, se devuelve esa. */
  sweep(now: Date = new Date()): Promise<SweepResult> {
    this.running ??= this.run(now).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(now: Date): Promise<SweepResult> {
    const issuedBefore = new Date(now.getTime() - ISSUED_SESSION_EXPIRY_MS);
    const activeBefore = new Date(now.getTime() - ACTIVE_SESSION_EXPIRY_MS);
    const orgIds = await this.db.staleVoiceSessionOrgs(issuedBefore, activeBefore, SWEEP_MAX_ORGS);
    const result: SweepResult = {
      organizations: orgIds.length,
      expiredTickets: 0,
      closedSessions: 0,
      failed: 0,
    };
    let budget = SWEEP_MAX_SESSIONS;

    for (const orgId of orgIds) {
      if (budget <= 0) break;
      try {
        const { expired, stale } = await this.db.asOrg(orgId, async (tx) => {
          // F8: una empresa suspendida no se toca (cerrar la sesión encolaría su evaluación con
          // IA); al reactivarla, la siguiente corrida la recoge.
          const org = await tx.organization.findUnique({
            where: { id: orgId },
            select: { suspendedAt: true },
          });
          if (org?.suspendedAt != null) return { expired: 0, stale: [] as string[] };
          const issued = await tx.voiceSession.findMany({
            where: { status: 'ISSUED', issuedAt: { lt: issuedBefore } },
            select: { id: true },
            take: budget,
          });
          // Condicionado al estado: si se canjeó entre medias, ya no se borra.
          const deleted = await tx.voiceSession.deleteMany({
            where: { id: { in: issued.map((s) => s.id) }, status: 'ISSUED' },
          });
          const active = await tx.voiceSession.findMany({
            where: { status: 'ACTIVE', redeemedAt: { lt: activeBefore } },
            orderBy: { redeemedAt: 'asc' },
            select: { id: true },
            take: Math.max(0, budget - deleted.count),
          });
          return { expired: deleted.count, stale: active.map((s) => s.id) };
        });
        result.expiredTickets += expired;
        budget -= expired;

        for (const voiceSessionId of stale) {
          budget -= 1;
          try {
            if (await this.behavioral.expireStaleSession(orgId, voiceSessionId)) {
              result.closedSessions += 1;
            }
          } catch (error) {
            // Una sesión con problemas no frena el resto; solo el nombre del error (sin PII).
            result.failed += 1;
            this.logger.warn(`Could not close a stale voice session (${errorName(error)})`);
          }
        }
      } catch (error) {
        result.failed += 1;
        this.logger.warn(`Voice session sweep failed for one organization (${errorName(error)})`);
      }
    }

    if (result.expiredTickets + result.closedSessions + result.failed > 0) {
      this.logger.log(
        `Voice sweep: ${String(result.expiredTickets)} tickets expired, ${String(result.closedSessions)} sessions closed, ${String(result.failed)} failed`,
      );
    }
    return result;
  }
}
