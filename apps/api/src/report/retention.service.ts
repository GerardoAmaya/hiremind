import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  assertTransition,
  isTerminalStatus,
  purgeInterviewDataJobSchema,
  RETENTION_ABANDONED_GRACE_DAYS,
  type ApiEnv,
  type PurgeInterviewDataJob,
  type PurgeReason,
} from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';
import { redactQuotes } from './report-evidence.js';

export const RETENTION_SWEEP_JOB = 'retention_sweep';
/** Ruta de Cloud Scheduler: POST /internal/v1/jobs/retention-sweep (token OIDC, diario). */
export const RETENTION_SWEEP_ROUTE = 'retention-sweep';
export const PURGE_INTERVIEW_JOB = 'purge_interview_data';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/purge-interview-data. */
export const PURGE_INTERVIEW_ROUTE = 'purge-interview-data';

/** Topes por corrida: lo que sobra queda para la siguiente (diaria). */
export const RETENTION_MAX_ORGS = 50;
export const RETENTION_MAX_INTERVIEWS = 200;
export const RETENTION_MAX_CVS = 200;
/** Intervalo del temporizador local (en producción lo dispara Cloud Scheduler). */
export const LOCAL_RETENTION_INTERVAL_MS = 24 * 60 * 60_000;

const DAY_MS = 86_400_000;

/** Cloud Scheduler manda `{}`; sin cuerpo también vale. Nada más se acepta. */
const sweepPayloadSchema = z.strictObject({}).optional();

export interface RetentionResult {
  organizations: number;
  interviews: number;
  cvs: number;
  failed: number;
}

export interface PurgeSummary {
  purged: boolean;
  recordings: number;
  transcriptSegments: number;
  evaluations: number;
  cv: boolean;
  snapshot: boolean;
  evidenceFiles: number;
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

/**
 * Retención y "borrar mis datos" (F7). La misma purga sirve a los dos: borra de R2 y de la base
 * las grabaciones (y sus filas), las transcripciones, el CV (y el perfil extraído), el snapshot de
 * la defensa y los archivos de evidencia de las entregas; reemplaza las citas del candidato en las
 * evaluaciones y en el informe por REDACTED_QUOTE. Conserva el informe, los puntajes y la bitácora.
 * Idempotente: una entrevista purgada (dataPurgedAt) no se vuelve a tocar; si R2 falla, la base
 * no cambia y la siguiente corrida reintenta. Cada purga queda en AuditLog sin datos personales.
 */
@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Retention');
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<RetentionResult> | undefined;

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly queue: JobQueue,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  onModuleInit(): void {
    this.queue.register<z.infer<typeof sweepPayloadSchema>>({
      name: RETENTION_SWEEP_JOB,
      route: RETENTION_SWEEP_ROUTE,
      schema: sweepPayloadSchema,
      // Sin reintentos: la siguiente corrida (diaria) recoge lo que falte.
      attempts: 1,
      handle: async () => {
        await this.sweep();
      },
      isRetryable: () => false,
      onFailure: () => Promise.resolve(),
    });
    this.queue.register<PurgeInterviewDataJob>({
      name: PURGE_INTERVIEW_JOB,
      route: PURGE_INTERVIEW_ROUTE,
      schema: purgeInterviewDataJobSchema,
      attempts: 3,
      handle: async (job) => {
        await this.purgeInterview(job.organizationId, job.interviewId, job.reason);
      },
      // R2 o la base caídos: se reintenta; si se agotan, la retención diaria lo vuelve a tomar
      // (dataDeletionRequestedAt queda marcado).
      isRetryable: () => true,
      onFailure: (_job, error) => {
        this.logger.warn(`Data purge failed (${errorName(error)})`);
        return Promise.resolve();
      },
    });
    if (!this.queue.dispatchesOverHttp && this.env.NODE_ENV === 'development') {
      this.timer = setInterval(() => {
        void this.sweep().catch((error: unknown) => {
          this.logger.warn(`Retention sweep failed (${errorName(error)})`);
        });
      }, LOCAL_RETENTION_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  /** Programa la purga de una entrevista ya (pedido del candidato). */
  schedulePurge(organizationId: string, interviewId: string): Promise<void> {
    return this.queue.enqueue(
      PURGE_INTERVIEW_JOB,
      { organizationId, interviewId, reason: 'candidate_request' } satisfies PurgeInterviewDataJob,
      { dedupeKey: `purge-${interviewId}` },
    );
  }

  /** Una corrida a la vez por proceso. */
  sweep(now: Date = new Date()): Promise<RetentionResult> {
    this.running ??= this.run(now).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(now: Date): Promise<RetentionResult> {
    const orgIds = await this.db.retentionDueOrgs(
      now,
      RETENTION_ABANDONED_GRACE_DAYS,
      RETENTION_MAX_ORGS,
    );
    const result: RetentionResult = {
      organizations: orgIds.length,
      interviews: 0,
      cvs: 0,
      failed: 0,
    };
    let budget = RETENTION_MAX_INTERVIEWS;
    let cvBudget = RETENTION_MAX_CVS;
    for (const orgId of orgIds) {
      if (budget <= 0 && cvBudget <= 0) break;
      try {
        const due = await this.db.asOrg(orgId, async (tx) => {
          const org = await tx.organization.findUniqueOrThrow({
            where: { id: orgId },
            select: { retentionDays: true },
          });
          const cutoff = new Date(now.getTime() - org.retentionDays * DAY_MS);
          const abandoned = new Date(
            now.getTime() - (org.retentionDays + RETENTION_ABANDONED_GRACE_DAYS) * DAY_MS,
          );
          const interviews = await tx.interview.findMany({
            where: {
              dataPurgedAt: null,
              OR: [
                { dataDeletionRequestedAt: { not: null } },
                {
                  status: { in: ['COMPLETED', 'EXPIRED', 'CANCELLED'] },
                  updatedAt: { lt: cutoff },
                },
                { updatedAt: { lt: abandoned } },
              ],
            },
            orderBy: { updatedAt: 'asc' },
            select: { id: true, dataDeletionRequestedAt: true },
            take: Math.max(0, budget),
          });
          // CV de candidatos sin ninguna entrevista viva (nunca invitados o ya purgados).
          const cvs = await tx.candidate.findMany({
            where: {
              cvKey: { not: null },
              createdAt: { lt: abandoned },
              interviews: { none: { dataPurgedAt: null } },
            },
            select: { id: true },
            take: Math.max(0, cvBudget),
          });
          return { interviews, cvs };
        });
        for (const interview of due.interviews) {
          budget -= 1;
          try {
            const reason: PurgeReason =
              interview.dataDeletionRequestedAt === null ? 'retention' : 'candidate_request';
            if ((await this.purgeInterview(orgId, interview.id, reason)).purged) {
              result.interviews += 1;
            }
          } catch (error) {
            result.failed += 1;
            this.logger.warn(`Could not purge an interview (${errorName(error)})`);
          }
        }
        for (const candidate of due.cvs) {
          cvBudget -= 1;
          try {
            if (await this.purgeOrphanCv(orgId, candidate.id)) result.cvs += 1;
          } catch (error) {
            result.failed += 1;
            this.logger.warn(`Could not purge a CV (${errorName(error)})`);
          }
        }
      } catch (error) {
        result.failed += 1;
        this.logger.warn(`Retention sweep failed for one organization (${errorName(error)})`);
      }
    }
    if (result.interviews + result.cvs + result.failed > 0) {
      this.logger.log(
        `Retention: ${String(result.interviews)} interviews purged, ${String(result.cvs)} CVs deleted, ${String(result.failed)} failed`,
      );
    }
    return result;
  }

  /** Purga una entrevista (idempotente). Primero R2, después la base en una transacción. */
  async purgeInterview(
    organizationId: string,
    interviewId: string,
    reason: PurgeReason,
  ): Promise<PurgeSummary> {
    const none: PurgeSummary = {
      purged: false,
      recordings: 0,
      transcriptSegments: 0,
      evaluations: 0,
      cv: false,
      snapshot: false,
      evidenceFiles: 0,
    };
    const plan = await this.db.asOrg(organizationId, async (tx) => {
      const interview = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { id: true, candidateId: true, dataPurgedAt: true },
      });
      if (interview === null || interview.dataPurgedAt !== null) return null;
      const recordings = await tx.recording.findMany({
        where: { round: { interviewId } },
        select: { id: true, key: true },
      });
      const bank = await tx.defenseBank.findUnique({
        where: { interviewId },
        select: { snapshotKey: true },
      });
      const deliverable = await tx.deliverable.findUnique({
        where: { interviewId },
        select: { evidenceKey: true },
      });
      const candidate = await tx.candidate.findUniqueOrThrow({
        where: { id: interview.candidateId },
        select: { cvKey: true },
      });
      const otherLive = await tx.interview.count({
        where: { candidateId: interview.candidateId, id: { not: interviewId }, dataPurgedAt: null },
      });
      // El CV es de la persona: con su pedido se borra siempre; por retención, solo si no le
      // queda ninguna otra entrevista viva en la empresa.
      const deleteCv =
        candidate.cvKey !== null && (reason === 'candidate_request' || otherLive === 0);
      return {
        candidateId: interview.candidateId,
        recordings,
        snapshotKey: bank?.snapshotKey ?? null,
        evidenceKey: deliverable?.evidenceKey ?? null,
        cvKey: deleteCv ? candidate.cvKey : null,
      };
    });
    if (plan === null) return none;

    const keys = [
      ...plan.recordings.map((r) => r.key),
      plan.snapshotKey,
      plan.evidenceKey,
      plan.cvKey,
    ].filter((k): k is string => k !== null);
    for (const key of keys) await this.storage.delete(key);

    return this.db.asOrg(organizationId, async (tx) => {
      const interview = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { status: true, dataPurgedAt: true },
      });
      if (interview === null || interview.dataPurgedAt !== null) return none;
      const remaining = await tx.recording.count({
        where: { round: { interviewId }, id: { notIn: plan.recordings.map((r) => r.id) } },
      });
      // Llegó una grabación nueva entre medias: se reintenta (sus archivos todavía están en R2).
      if (remaining > 0) throw new Error('New recordings arrived during the purge');
      const recordings = await tx.recording.deleteMany({
        where: { id: { in: plan.recordings.map((r) => r.id) } },
      });
      const segments = await tx.transcriptSegment.deleteMany({ where: { round: { interviewId } } });
      const snapshot = await tx.defenseBank.updateMany({
        where: { interviewId, snapshotKey: { not: null } },
        data: { snapshotKey: null, snapshotFiles: [] },
      });
      const evidence = await tx.deliverable.updateMany({
        where: { interviewId, evidenceKey: { not: null } },
        data: { evidenceKey: null, evidenceSizeBytes: null, evidenceUploadedAt: null },
      });
      if (plan.cvKey !== null) {
        await tx.candidate.updateMany({
          where: { id: plan.candidateId, cvKey: plan.cvKey },
          data: { cvKey: null, cvSizeBytes: null, profile: Prisma.DbNull, profilePromptRef: null },
        });
      }
      // Citas del candidato en las evaluaciones y en el informe (informe anonimizado).
      const evaluations = await tx.evaluation.findMany({
        where: { round: { interviewId } },
        select: { id: true, result: true },
      });
      for (const evaluation of evaluations) {
        // La evaluación es de solo agregar: la redacción pasa por app.redact_evaluation (consulta
        // parametrizada; la función solo toca filas de la empresa del contexto).
        const redacted = JSON.stringify(redactQuotes(evaluation.result));
        await tx.$queryRaw`SELECT app.redact_evaluation(${evaluation.id}::uuid, ${redacted}::jsonb)`;
      }
      const report = await tx.report.findUnique({
        where: { interviewId },
        select: { id: true, narrative: true },
      });
      if (report !== null) {
        await tx.report.update({
          where: { id: report.id },
          data: {
            version: { increment: 1 },
            ...(report.narrative === null
              ? {}
              : { narrative: redactQuotes(report.narrative) as Prisma.InputJsonValue }),
          },
        });
      }
      // Enlaces compartidos del informe: se borran (la vista pública ya no tiene qué mostrar).
      const shares = await tx.reportShare.deleteMany({ where: { interviewId } });
      const cancel = !isTerminalStatus(interview.status);
      if (cancel) assertTransition(interview.status, 'CANCELLED');
      await tx.interview.update({
        where: { id: interviewId },
        data: { dataPurgedAt: new Date(), ...(cancel ? { status: 'CANCELLED' } : {}) },
      });
      const summary: PurgeSummary = {
        purged: true,
        recordings: recordings.count,
        transcriptSegments: segments.count,
        evaluations: evaluations.length,
        cv: plan.cvKey !== null,
        snapshot: snapshot.count > 0,
        evidenceFiles: evidence.count,
      };
      // Sin datos personales: solo conteos y el motivo.
      await audit(tx, {
        organizationId,
        actorId: null,
        action: 'interview.data_purged',
        targetType: 'Interview',
        targetId: interviewId,
        before: { status: interview.status },
        after: {
          reason,
          status: cancel ? 'CANCELLED' : interview.status,
          recordings: summary.recordings,
          transcriptSegments: summary.transcriptSegments,
          evaluationsRedacted: summary.evaluations,
          cv: summary.cv,
          snapshot: summary.snapshot,
          evidenceFiles: summary.evidenceFiles,
          shareLinks: shares.count,
        },
      });
      return summary;
    });
  }

  /** CV de un candidato sin entrevistas vivas, vencido por retención. */
  private async purgeOrphanCv(organizationId: string, candidateId: string): Promise<boolean> {
    const cvKey = await this.db.asOrg(organizationId, async (tx) => {
      const candidate = await tx.candidate.findUnique({
        where: { id: candidateId },
        select: { cvKey: true },
      });
      return candidate?.cvKey ?? null;
    });
    if (cvKey === null) return false;
    await this.storage.delete(cvKey);
    return this.db.asOrg(organizationId, async (tx) => {
      const updated = await tx.candidate.updateMany({
        where: { id: candidateId, cvKey },
        data: { cvKey: null, cvSizeBytes: null, profile: Prisma.DbNull, profilePromptRef: null },
      });
      if (updated.count !== 1) return false;
      await audit(tx, {
        organizationId,
        actorId: null,
        action: 'candidate.cv_purged',
        targetType: 'Candidate',
        targetId: candidateId,
        after: { reason: 'retention' },
      });
      return true;
    });
  }
}
