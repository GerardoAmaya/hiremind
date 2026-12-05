import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';
import { CareersMetricsService } from './careers-metrics.service.js';
import { CareersPublicService } from './careers-public.service.js';

export const CAREERS_SWEEP_JOB = 'careers_sweep';
/**
 * Ruta de Cloud Scheduler: POST /internal/v1/jobs/careers-sweep (token OIDC, cada hora).
 * Mientras no exista ese job, el barrido de demos (cada 15 min) también lo dispara.
 *
 *   gcloud scheduler jobs create http hiremind-careers-sweep \
 *     --project=hiremind-gamaya --location=us-central1 --schedule="0 * * * *" \
 *     --uri="https://<api>/internal/v1/jobs/careers-sweep" --http-method=POST \
 *     --headers="Content-Type=application/json" --message-body='{}' \
 *     --oidc-service-account-email=hiremind-tasks@hiremind-gamaya.iam.gserviceaccount.com \
 *     --oidc-token-audience="https://<api>"
 */
export const CAREERS_SWEEP_ROUTE = 'careers-sweep';
export const CAREERS_SWEEP_MAX_ORGS = 50;
export const CAREERS_SWEEP_MAX_ROWS = 200;
/** Perfiles en cola por cuota que se reintentan por empresa y corrida (no agota la cuota de golpe). */
export const CAREERS_PROFILE_RETRIES_PER_ORG = 5;
const LOCAL_CAREERS_SWEEP_INTERVAL_MS = 60 * 60_000;

const sweepPayloadSchema = z.strictObject({}).optional();

export interface CareersSweepResult {
  purged: number;
  files: number;
  profilesQueued: number;
  failed: number;
  /** Cuentas de candidato: links mágicos y refresh tokens vencidos borrados. */
  candidateAuthPurged?: number;
  /** Contadores de métricas más viejos que la retención, borrados. */
  metricsPurged?: number;
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

/**
 * Barrido de careers: borra las aplicaciones sin confirmar vencidas (fila y CV en R2), reintenta
 * los perfiles que quedaron en cola por cuota de IA y aplica la retención de las métricas. Idempotente: si R2 falla, la fila queda para
 * la siguiente corrida.
 */
@Injectable()
export class CareersSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('CareersSweep');
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<CareersSweepResult> | undefined;

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly queue: JobQueue,
    private readonly careers: CareersPublicService,
    private readonly metrics: CareersMetricsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  onModuleInit(): void {
    this.queue.register<z.infer<typeof sweepPayloadSchema>>({
      name: CAREERS_SWEEP_JOB,
      route: CAREERS_SWEEP_ROUTE,
      schema: sweepPayloadSchema,
      attempts: 1,
      handle: async () => {
        await this.sweep();
      },
      isRetryable: () => false,
      onFailure: () => Promise.resolve(),
    });
    if (!this.queue.dispatchesOverHttp && this.env.NODE_ENV === 'development') {
      this.timer = setInterval(() => {
        void this.sweep().catch((error: unknown) => {
          this.logger.warn(`Careers sweep failed (${errorName(error)})`);
        });
      }, LOCAL_CAREERS_SWEEP_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  /** Una corrida a la vez por proceso. */
  sweep(now: Date = new Date()): Promise<CareersSweepResult> {
    this.running ??= this.run(now).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(now: Date): Promise<CareersSweepResult> {
    const result: CareersSweepResult = { purged: 0, files: 0, profilesQueued: 0, failed: 0 };
    const orgIds = await this.db.careersSweepOrgs(now, CAREERS_SWEEP_MAX_ORGS);
    for (const orgId of orgIds) {
      try {
        await this.purgeExpired(orgId, now, result);
        await this.retryProfiles(orgId, result);
      } catch (error) {
        result.failed += 1;
        this.logger.warn(`Careers sweep failed for one organization (${errorName(error)})`);
      }
    }
    try {
      const swept = await this.db.sweepCandidateAuth();
      result.candidateAuthPurged = swept.links + swept.tokens;
    } catch (error) {
      result.failed += 1;
      this.logger.warn(`Candidate auth sweep failed (${errorName(error)})`);
    }
    try {
      result.metricsPurged = await this.metrics.purgeExpired(now);
    } catch (error) {
      result.failed += 1;
      this.logger.warn(`Careers metrics retention failed (${errorName(error)})`);
    }
    if (result.purged + result.profilesQueued + result.failed > 0) {
      this.logger.log(
        `Careers sweep: ${String(result.purged)} unconfirmed purged, ${String(result.profilesQueued)} profiles queued, ${String(result.failed)} failed`,
      );
    }
    return result;
  }

  private async purgeExpired(orgId: string, now: Date, result: CareersSweepResult): Promise<void> {
    const expired = await this.db.asOrg(orgId, (tx) =>
      tx.application.findMany({
        where: { status: 'PENDING_CONFIRMATION', confirmExpiresAt: { lt: now } },
        select: { id: true, cvKey: true },
        take: CAREERS_SWEEP_MAX_ROWS,
      }),
    );
    if (expired.length === 0) return;
    const deleted: string[] = [];
    for (const app of expired) {
      try {
        if (app.cvKey !== null) {
          await this.storage.delete(app.cvKey);
          result.files += 1;
        }
        deleted.push(app.id);
      } catch (error) {
        result.failed += 1;
        this.logger.warn(`Could not delete an unconfirmed CV (${errorName(error)})`);
      }
    }
    if (deleted.length === 0) return;
    await this.db.asOrg(orgId, async (tx) => {
      const removed = await tx.application.deleteMany({
        where: {
          id: { in: deleted },
          status: 'PENDING_CONFIRMATION',
          confirmExpiresAt: { lt: now },
        },
      });
      result.purged += removed.count;
      // Sin datos personales: solo el conteo.
      await audit(tx, {
        organizationId: orgId,
        actorId: null,
        action: 'application.unconfirmed_purged',
        after: { count: removed.count },
      });
    });
  }

  private async retryProfiles(orgId: string, result: CareersSweepResult): Promise<void> {
    const deferred = await this.db.asOrg(orgId, (tx) =>
      tx.application.findMany({
        where: { profileDeferred: true, candidateId: { not: null } },
        select: { id: true, candidateId: true },
        orderBy: { confirmedAt: 'asc' },
        take: CAREERS_PROFILE_RETRIES_PER_ORG,
      }),
    );
    for (const app of deferred) {
      if (app.candidateId === null) continue;
      const queued = await this.careers.queueProfile(orgId, app.candidateId, app.id);
      // Sin cuota todavía: no tiene sentido seguir con esta empresa en esta corrida.
      if (!queued) break;
      result.profilesQueued += 1;
    }
  }
}
