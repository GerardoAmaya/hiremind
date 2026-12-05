import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { z } from 'zod';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { CareersSweepService } from '../careers/careers-sweep.service.js';

export const DEMO_SWEEP_JOB = 'demo_sweep';
/**
 * Ruta de Cloud Scheduler: POST /internal/v1/jobs/demo-sweep (token OIDC, cada 15 min).
 *
 *   gcloud scheduler jobs create http hiremind-demo-sweep \
 *     --project=hiremind-gamaya --location=us-central1 --schedule="*\/15 * * * *" \
 *     --uri="https://<api>/internal/v1/jobs/demo-sweep" --http-method=POST \
 *     --headers="Content-Type=application/json" --message-body='{}' \
 *     --oidc-service-account-email=hiremind-tasks@hiremind-gamaya.iam.gserviceaccount.com \
 *     --oidc-token-audience="https://<api>"
 */
export const DEMO_SWEEP_ROUTE = 'demo-sweep';
/** Topes por corrida: lo que sobra queda para la siguiente. */
export const DEMO_SWEEP_MAX_ORGS = 50;
/** Los conteos de inicios por IP solo sirven para el día: se borran a los 2 días. */
export const DEMO_START_RETENTION_MS = 2 * 86_400_000;
/** Temporizador local (en producción lo dispara Cloud Scheduler). */
export const LOCAL_DEMO_SWEEP_INTERVAL_MS = 15 * 60_000;

const sweepPayloadSchema = z.strictObject({}).optional();

export interface DemoSweepResult {
  organizations: number;
  files: number;
  failed: number;
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

/**
 * Barrido de demos vencidas (F8): borra de R2 los archivos de la empresa (CV, grabaciones,
 * snapshots, evidencias, artefactos de retos) y después, en orden por las FK RESTRICT, sus filas:
 * entrevistas (con rondas, calificaciones, informes...), vacantes (con retos), candidatos,
 * personas, el usuario visitante y la empresa. Idempotente: si R2 falla, la empresa queda para
 * la siguiente corrida.
 */
@Injectable()
export class DemoSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('DemoSweep');
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<DemoSweepResult> | undefined;

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly queue: JobQueue,
    private readonly policy: OrgPolicyService,
    private readonly careersSweep: CareersSweepService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  onModuleInit(): void {
    this.queue.register<z.infer<typeof sweepPayloadSchema>>({
      name: DEMO_SWEEP_JOB,
      route: DEMO_SWEEP_ROUTE,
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
          this.logger.warn(`Demo sweep failed (${errorName(error)})`);
        });
      }, LOCAL_DEMO_SWEEP_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  /** Una corrida a la vez por proceso. */
  sweep(now: Date = new Date()): Promise<DemoSweepResult> {
    this.running ??= this.run(now).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(now: Date): Promise<DemoSweepResult> {
    const result: DemoSweepResult = { organizations: 0, files: 0, failed: 0 };
    const orgIds = await this.db.expiredDemoOrgs(DEMO_SWEEP_MAX_ORGS);
    for (const orgId of orgIds) {
      try {
        result.files += await this.deleteOrg(orgId);
        result.organizations += 1;
      } catch (error) {
        result.failed += 1;
        this.logger.warn(`Demo org deletion failed (${errorName(error)})`);
      }
    }
    await this.db.withoutOrg((tx) =>
      tx.demoStart.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - DEMO_START_RETENTION_MS) } },
      }),
    );
    // Careers: la purga de aplicaciones sin confirmar viaja con este barrido (cada 15 min) además
    // de su propia ruta; un fallo allí no tumba el barrido de demos.
    await this.careersSweep.sweep(now).catch((error: unknown) => {
      this.logger.warn(`Careers sweep failed (${errorName(error)})`);
    });
    if (result.organizations > 0 || result.failed > 0) {
      this.logger.log(
        `Demo sweep: ${String(result.organizations)} orgs, ${String(result.files)} files, ${String(result.failed)} failed`,
      );
    }
    return result;
  }

  /** Borra una empresa demo vencida. Devuelve cuántos archivos de R2 borró. */
  async deleteOrg(orgId: string): Promise<number> {
    const keys = await this.db.asOrg(orgId, async (tx) => {
      const org = await tx.organization.findUnique({
        where: { id: orgId },
        select: { isDemo: true, demoExpiresAt: true },
      });
      // Defensa en profundidad: jamás se borra una empresa real ni una demo vigente.
      if (org?.isDemo !== true || org.demoExpiresAt === null || org.demoExpiresAt > new Date()) {
        return null;
      }
      const [recordings, candidates, banks, deliverables, challenges] = await Promise.all([
        tx.recording.findMany({ select: { key: true } }),
        tx.candidate.findMany({ where: { cvKey: { not: null } }, select: { cvKey: true } }),
        tx.defenseBank.findMany({
          where: { snapshotKey: { not: null } },
          select: { snapshotKey: true },
        }),
        tx.deliverable.findMany({
          where: { evidenceKey: { not: null } },
          select: { evidenceKey: true },
        }),
        tx.challenge.findMany({
          select: {
            testsKey: true,
            referenceKey: true,
            templateKey: true,
            bugsKey: true,
            workbookKey: true,
          },
        }),
      ]);
      return [
        ...recordings.map((r) => r.key),
        ...candidates.map((c) => c.cvKey),
        ...banks.map((b) => b.snapshotKey),
        ...deliverables.map((d) => d.evidenceKey),
        ...challenges.flatMap((c) => [
          c.testsKey,
          c.referenceKey,
          c.templateKey,
          c.bugsKey,
          c.workbookKey,
        ]),
      ].filter((k): k is string => k !== null);
    });
    if (keys === null) return 0;
    for (const key of keys) await this.storage.delete(key);

    await this.db.asOrg(orgId, async (tx) => {
      // Orden por las FK RESTRICT (Interview -> Job, Grade/CandidateRepo -> Challenge, Job -> Persona).
      await tx.interview.deleteMany({});
      await tx.job.deleteMany({});
      await tx.candidate.deleteMany({});
      await tx.persona.deleteMany({ where: { organizationId: orgId } });
      const members = await tx.membership.findMany({ select: { userId: true } });
      // Usuarios de la demo: solo los creados por ella (dominio reservado), nunca una cuenta real.
      await tx.user.deleteMany({
        where: {
          id: { in: members.map((m) => m.userId) },
          email: { endsWith: '@demo.hiremind.invalid' },
        },
      });
      await tx.organization.deleteMany({ where: { id: orgId, isDemo: true } });
    });
    this.policy.forget(orgId);
    return keys.length;
  }
}
