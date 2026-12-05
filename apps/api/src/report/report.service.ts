import { Injectable } from '@nestjs/common';
import {
  allowedVerdicts,
  assertTransition,
  candidateFeedbackContentSchema,
  dataDeletionRequestSchema,
  isTerminalStatus,
  reportNarrativeSchema,
  reportReviewReasonSchema,
  COMPARE_MAX_ITEMS,
  REPORT_MAX_ATTEMPTS,
  roundWeightsSchema,
  technicalInterviewWeightsSchema,
  verdictSchema,
  DEFAULT_ROUND_WEIGHTS,
  DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
  type CandidateFeedbackView,
  type DataDeletionRequest,
  type DataDeletionStatus,
  type JobCandidateComparison,
  type JobComparison,
  type PrivacySettings,
  type ReportAdjustmentList,
  type ReportAdjustmentRequest,
  type ReportView,
  type Verdict,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import type { CandidateClaims } from '../auth/token.service.js';
import { loadInterviewForSession } from '../candidate-portal/candidate-portal.service.js';
import { badRequest, conflict, notFound, unauthorized } from '../common/api-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { sortCompareItems, toCompareItem } from './report-compare.js';
import { storedParts } from './report-data.js';
import { ReportProcessor } from './report.processor.js';
import { resolveVerdict, withTotals } from './report-scoring.js';
import { RetentionService } from './retention.service.js';

const reportNotFound = () => notFound('Report not found');

const reportSelect = {
  id: true,
  interviewId: true,
  status: true,
  version: true,
  attempt: true,
  parts: true,
  computedScore: true,
  score: true,
  renormalized: true,
  missingParts: true,
  aiVerdict: true,
  verdict: true,
  verdictAdjusted: true,
  verdictClamped: true,
  needsHumanReview: true,
  reviewReasons: true,
  narrative: true,
  narrativeError: true,
  promptRef: true,
  provider: true,
  model: true,
  aiCallIds: true,
  discardedEvidence: true,
  candidateFeedback: true,
  candidateFeedbackState: true,
  generatedAt: true,
  updatedAt: true,
  organization: { select: { candidateFeedback: true } },
  _count: { select: { overrides: true } },
  interview: {
    select: {
      dataPurgedAt: true,
      candidate: { select: { id: true, name: true } },
      grade: { select: { template: true, status: true } },
      job: {
        select: {
          id: true,
          title: true,
          level: true,
          language: true,
          template: true,
          evaluationMode: true,
        },
      },
    },
  },
} as const;

type ReportRow = NonNullable<Awaited<ReturnType<typeof findReport>>>;

export function findReport(tx: Tx, interviewId: string) {
  return tx.report.findUnique({ where: { interviewId }, select: reportSelect });
}

const verdictOrNull = (value: string | null): Verdict | null => {
  const parsed = verdictSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

interface FeedbackResult {
  view: CandidateFeedbackView;
  enqueue?: { reportId: string; attempt: number; version: number };
}

const FEEDBACK_STATES = ['none', 'pending', 'ready', 'failed'] as const;

/** Fila -> vista del reclutador (validada por forma en el contrato). */
export function toReportView(row: ReportRow): ReportView {
  const narrative = reportNarrativeSchema.safeParse(row.narrative);
  const content = candidateFeedbackContentSchema.safeParse(row.candidateFeedback);
  const state = FEEDBACK_STATES.find((s) => s === row.candidateFeedbackState) ?? 'none';
  return {
    id: row.id,
    interviewId: row.interviewId,
    status: row.status,
    version: row.version,
    attempt: row.attempt,
    language: row.interview.job.language,
    template: row.interview.grade?.template ?? row.interview.job.template,
    evaluationMode: row.interview.job.evaluationMode,
    candidate: { id: row.interview.candidate.id, name: row.interview.candidate.name },
    job: {
      id: row.interview.job.id,
      title: row.interview.job.title,
      level: row.interview.job.level,
    },
    parts: storedParts(row.parts),
    computedScore: row.computedScore,
    score: row.score,
    renormalized: row.renormalized,
    missingParts: storedParts(row.parts)
      .filter((p) => row.missingParts.includes(p.key))
      .map((p) => p.key),
    allowedVerdicts: row.score === null ? [] : allowedVerdicts(row.score),
    aiVerdict: verdictOrNull(row.aiVerdict),
    verdict: verdictOrNull(row.verdict),
    verdictAdjusted: row.verdictAdjusted,
    verdictClamped: row.verdictClamped,
    needsHumanReview: row.needsHumanReview,
    reviewReasons: row.reviewReasons.flatMap((r) => {
      const parsed = reportReviewReasonSchema.safeParse(r);
      return parsed.success ? [parsed.data] : [];
    }),
    narrative: narrative.success ? narrative.data : null,
    narrativeError: row.narrativeError,
    promptRef: row.promptRef,
    provider: row.provider,
    model: row.model,
    aiCallIds: row.aiCallIds,
    discardedEvidence: row.discardedEvidence,
    candidateFeedback: {
      enabled: row.organization.candidateFeedback,
      status: state,
      generatedAt: content.success ? content.data.generatedAt : null,
      content: content.success ? content.data : null,
    },
    adjustments: row._count.overrides,
    dataPurgedAt: row.interview.dataPurgedAt?.toISOString() ?? null,
    generatedAt: row.generatedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Sesión del candidato que también vale con la entrevista cerrada: COMPLETED (resumen y "borrar
 * mis datos") o CANCELLED por su propio pedido de borrado (para ver el estado). Mismo link y
 * vigencia que la sesión normal.
 */
async function loadCandidateInterview(tx: Tx, claims: CandidateClaims) {
  const open = await loadInterviewForSession(tx, claims, { allowClosed: true });
  if (open === null) return null;
  return tx.interview.findUniqueOrThrow({
    where: { id: open.id },
    select: {
      id: true,
      status: true,
      candidateId: true,
      dataDeletionRequestedAt: true,
      dataPurgedAt: true,
    },
  });
}

function deletionStatus(row: {
  dataDeletionRequestedAt: Date | null;
  dataPurgedAt: Date | null;
}): DataDeletionStatus {
  return {
    state:
      row.dataPurgedAt !== null
        ? 'completed'
        : row.dataDeletionRequestedAt !== null
          ? 'scheduled'
          : 'none',
    requestedAt: row.dataDeletionRequestedAt?.toISOString() ?? null,
    completedAt: row.dataPurgedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class ReportService {
  constructor(
    private readonly db: DbService,
    private readonly processor: ReportProcessor,
    private readonly retention: RetentionService,
  ) {}

  // -------------------------------------------------------------------------------------------
  // Reclutador
  // -------------------------------------------------------------------------------------------

  async view(interviewId: string): Promise<ReportView> {
    const row = await this.db.tenant((tx) => findReport(tx, interviewId));
    if (row === null) throw reportNotFound();
    return toReportView(row);
  }

  /**
   * Ajuste manual con motivo y concurrencia optimista. Recalcula el total y el veredicto vigente,
   * guarda el ajuste (solo de agregar) y lo registra en AuditLog, todo en una transacción.
   */
  async adjust(
    auth: AuthContext,
    interviewId: string,
    input: ReportAdjustmentRequest,
  ): Promise<ReportView> {
    const row = await this.db.tenant(async (tx) => {
      const report = await tx.report.findUnique({
        where: { interviewId },
        select: {
          id: true,
          status: true,
          version: true,
          parts: true,
          aiVerdict: true,
          verdict: true,
          verdictAdjusted: true,
          verdictClamped: true,
          reviewReasons: true,
          interview: { select: { grade: { select: { partial: true } } } },
        },
      });
      if (report === null) throw reportNotFound();
      if (report.status !== 'READY') throw conflict('The report is not ready');
      if (report.version !== input.version) throw conflict('The report changed, reload it');

      let parts = storedParts(report.parts);
      let verdictAdjusted = report.verdictAdjusted;
      let humanVerdict = verdictOrNull(report.verdict);
      let from: { score: number | null; verdict: Verdict | null };
      let to: { score: number | null; verdict: Verdict | null };

      if (input.target === 'verdict') {
        const aiVerdict = verdictOrNull(report.aiVerdict);
        const next = input.verdict ?? null;
        from = { score: null, verdict: verdictOrNull(report.verdict) };
        to = { score: null, verdict: next ?? aiVerdict };
        if (next === null && !report.verdictAdjusted) {
          throw badRequest('The verdict is not adjusted');
        }
        verdictAdjusted = next !== null;
        humanVerdict = next;
      } else {
        const part = parts.find((p) => p.key === input.target);
        if (part === undefined) throw badRequest('Unknown report part');
        const next = input.score ?? null;
        if (next === null && !part.adjusted) throw badRequest('The part is not adjusted');
        from = { score: part.score, verdict: null };
        to = { score: next ?? part.computedScore, verdict: null };
        parts = parts.map((p) =>
          p.key === input.target ? { ...p, score: to.score, adjusted: next !== null } : p,
        );
      }
      const totals = withTotals(parts);
      const verdict = resolveVerdict({
        score: totals.score,
        proposed: verdictOrNull(report.aiVerdict),
        clampedBefore: report.verdictClamped,
        humanVerdict,
        verdictAdjusted,
        reasons: report.reviewReasons.flatMap((r) => {
          const parsed = reportReviewReasonSchema.safeParse(r);
          return parsed.success ? [parsed.data] : [];
        }),
        missingParts: totals.missingParts,
        partialGrade: report.interview.grade?.partial === true,
      });
      const version = report.version + 1;
      const updated = await tx.report.updateMany({
        where: { id: report.id, version: report.version, status: 'READY' },
        data: {
          version,
          parts: totals.parts,
          score: totals.score,
          renormalized: totals.renormalized,
          missingParts: totals.missingParts,
          aiVerdict: verdict.aiVerdict,
          verdict: verdict.verdict,
          verdictAdjusted: verdict.verdictAdjusted,
          verdictClamped: verdict.verdictClamped,
          needsHumanReview: verdict.needsHumanReview,
          reviewReasons: verdict.reviewReasons,
        },
      });
      if (updated.count !== 1) throw conflict('The report changed, reload it');
      const override = await tx.scoreOverride.create({
        data: {
          organizationId: auth.orgId,
          reportId: report.id,
          actorId: auth.userId,
          target: input.target,
          fromScore: from.score,
          toScore: to.score,
          fromVerdict: from.verdict,
          toVerdict: to.verdict,
          reason: input.reason,
          reportVersion: version,
        },
        select: { id: true },
      });
      // El motivo queda en ScoreOverride (lo escribe el reclutador); la bitácora guarda el cambio.
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'report.adjusted',
        targetType: 'Report',
        targetId: report.id,
        before: { target: input.target, score: from.score, verdict: from.verdict },
        after: {
          target: input.target,
          score: to.score,
          verdict: to.verdict,
          finalScore: totals.score,
          finalVerdict: verdict.verdict,
          overrideId: override.id,
          version,
        },
      });
      return findReport(tx, interviewId);
    });
    if (row === null) throw reportNotFound();
    return toReportView(row);
  }

  async adjustments(interviewId: string): Promise<ReportAdjustmentList> {
    const rows = await this.db.tenant(async (tx) => {
      const report = await tx.report.findUnique({ where: { interviewId }, select: { id: true } });
      if (report === null) return null;
      return tx.scoreOverride.findMany({
        where: { reportId: report.id },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          id: true,
          target: true,
          fromScore: true,
          toScore: true,
          fromVerdict: true,
          toVerdict: true,
          reason: true,
          reportVersion: true,
          createdAt: true,
          actor: { select: { id: true, name: true } },
        },
      });
    });
    if (rows === null) throw reportNotFound();
    return {
      items: rows.map((r) => ({
        id: r.id,
        target: r.target as ReportAdjustmentRequest['target'],
        fromScore: r.fromScore,
        toScore: r.toScore,
        fromVerdict: verdictOrNull(r.fromVerdict),
        toVerdict: verdictOrNull(r.toVerdict),
        reason: r.reason,
        actor: r.actor,
        reportVersion: r.reportVersion,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /** Rehace la narrativa y el veredicto de la IA (conserva los ajustes). */
  async regenerate(auth: AuthContext, interviewId: string): Promise<ReportView> {
    const result = await this.db.tenant(async (tx) => {
      const report = await tx.report.findUnique({
        where: { interviewId },
        select: { id: true, status: true, attempt: true },
      });
      if (report === null) throw reportNotFound();
      if (report.status !== 'READY' && report.status !== 'FAILED') {
        throw conflict('The report is being generated');
      }
      if (report.attempt >= REPORT_MAX_ATTEMPTS) throw conflict('Too many regenerations');
      const attempt = report.attempt + 1;
      const updated = await tx.report.updateMany({
        where: { id: report.id, attempt: report.attempt, status: report.status },
        data: { status: 'PENDING', attempt, leaseUntil: null, version: { increment: 1 } },
      });
      if (updated.count !== 1) throw conflict('The report changed, reload it');
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'report.regenerate_requested',
        targetType: 'Report',
        targetId: report.id,
        before: { status: report.status, attempt: report.attempt },
        after: { status: 'PENDING', attempt },
      });
      return { id: report.id, attempt, row: await findReport(tx, interviewId) };
    });
    await this.processor.enqueueBuild(auth.orgId, result.id, result.attempt);
    if (result.row === null) throw reportNotFound();
    return toReportView(result.row);
  }

  /** Fila completa para el PDF (solo READY). */
  async forPdf(interviewId: string) {
    const data = await this.db.tenant(async (tx) => {
      const row = await findReport(tx, interviewId);
      if (row === null) return null;
      const org = await tx.organization.findFirstOrThrow({ select: { name: true } });
      const adjustments = await tx.scoreOverride.findMany({
        where: { reportId: row.id },
        orderBy: { createdAt: 'asc' },
        take: 100,
        select: {
          target: true,
          fromScore: true,
          toScore: true,
          fromVerdict: true,
          toVerdict: true,
          reason: true,
          createdAt: true,
          actor: { select: { name: true } },
        },
      });
      return { row, organizationName: org.name, adjustments };
    });
    if (data === null) throw reportNotFound();
    if (data.row.status !== 'READY') throw conflict('The report is not ready');
    return {
      view: toReportView(data.row),
      organizationName: data.organizationName,
      adjustments: data.adjustments,
    };
  }

  /** Comparador del kanban: candidatos de la vacante con su total y veredicto. */
  async comparison(jobId: string): Promise<JobComparison> {
    const data = await this.db.tenant(async (tx) => {
      const job = await tx.job.findUnique({
        where: { id: jobId },
        select: {
          id: true,
          weights: true,
          evaluationMode: true,
          technicalInterviewWeights: true,
        },
      });
      if (job === null) return null;
      const interviews = await tx.interview.findMany({
        where: { jobId },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          status: true,
          decision: true,
          updatedAt: true,
          candidate: { select: { id: true, name: true } },
          report: {
            select: {
              status: true,
              score: true,
              verdict: true,
              needsHumanReview: true,
              parts: true,
            },
          },
        },
      });
      return { job, interviews };
    });
    if (data === null) throw notFound('Job not found');
    const weights = roundWeightsSchema.safeParse(data.job.weights);
    const technicalWeights = technicalInterviewWeightsSchema.safeParse(
      data.job.technicalInterviewWeights,
    );
    const items = data.interviews.map((i) => ({
      interviewId: i.id,
      candidateId: i.candidate.id,
      candidateName: i.candidate.name,
      interviewStatus: i.status,
      decision: i.decision,
      reportStatus: i.report?.status ?? null,
      score: i.report?.score ?? null,
      verdict: verdictOrNull(i.report?.verdict ?? null),
      needsHumanReview: i.report?.needsHumanReview ?? false,
      parts: storedParts(i.report?.parts).map((p) => ({ key: p.key, score: p.score })),
      updatedAt: i.updatedAt.toISOString(),
    }));
    items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return {
      jobId: data.job.id,
      weights: weights.success ? weights.data : DEFAULT_ROUND_WEIGHTS,
      evaluationMode: data.job.evaluationMode,
      technicalWeights: technicalWeights.success
        ? technicalWeights.data
        : DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
      items,
    };
  }

  /**
   * Comparar candidatos lado a lado: entrevistas de la vacante con informe READY y lo que ese
   * informe ya calculó (partes, total, veredicto, primeros hallazgos con evidencia). Sin IA.
   */
  async compare(jobId: string): Promise<JobCandidateComparison> {
    const data = await this.db.tenant(async (tx) => {
      const job = await tx.job.findUnique({
        where: { id: jobId },
        select: { id: true, title: true, level: true },
      });
      if (job === null) return null;
      const interviews = await tx.interview.findMany({
        where: { jobId, report: { is: { status: 'READY' } } },
        orderBy: { createdAt: 'desc' },
        take: COMPARE_MAX_ITEMS,
        select: {
          id: true,
          status: true,
          // Decisión y fecha (el motivo interno no entra en la comparación).
          decision: true,
          decidedAt: true,
          dataPurgedAt: true,
          candidate: { select: { id: true, name: true } },
          report: {
            select: {
              score: true,
              computedScore: true,
              verdict: true,
              verdictAdjusted: true,
              needsHumanReview: true,
              renormalized: true,
              parts: true,
              narrative: true,
              generatedAt: true,
            },
          },
        },
      });
      return { job, interviews };
    });
    if (data === null) throw notFound('Job not found');
    const items = data.interviews.flatMap((i) =>
      i.report === null ? [] : [toCompareItem({ ...i, report: i.report })],
    );
    return { job: data.job, items: sortCompareItems(items) };
  }

  async privacySettings(): Promise<PrivacySettings> {
    const org = await this.db.tenant((tx) =>
      tx.organization.findFirstOrThrow({
        select: { retentionDays: true, candidateFeedback: true },
      }),
    );
    return org;
  }

  async updatePrivacySettings(auth: AuthContext, input: PrivacySettings): Promise<PrivacySettings> {
    return this.db.tenant(async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({
        where: { id: auth.orgId },
        select: { retentionDays: true, candidateFeedback: true },
      });
      const after = await tx.organization.update({
        where: { id: auth.orgId },
        data: input,
        select: { retentionDays: true, candidateFeedback: true },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'org.privacy_updated',
        targetType: 'Organization',
        targetId: auth.orgId,
        before,
        after,
      });
      return after;
    });
  }

  // -------------------------------------------------------------------------------------------
  // Candidato
  // -------------------------------------------------------------------------------------------

  /**
   * Resumen amable para el candidato: solo si la empresa lo activó, la entrevista está COMPLETED,
   * el informe READY y sus datos no se purgaron. Si falta generarlo, se encola una vez.
   */
  async candidateFeedback(claims: CandidateClaims): Promise<CandidateFeedbackView> {
    const result = await this.db.asOrg(claims.orgId, async (tx): Promise<FeedbackResult | null> => {
      const interview = await loadCandidateInterview(tx, claims);
      if (interview === null) return null;
      const unavailable: FeedbackResult = {
        view: { state: 'unavailable', feedback: null },
      };
      if (interview.status !== 'COMPLETED' || interview.dataPurgedAt !== null) return unavailable;
      const report = await tx.report.findUnique({
        where: { interviewId: interview.id },
        select: {
          id: true,
          status: true,
          attempt: true,
          version: true,
          narrative: true,
          candidateFeedback: true,
          candidateFeedbackState: true,
          organization: { select: { candidateFeedback: true } },
        },
      });
      if (report?.status !== 'READY' || !report.organization.candidateFeedback) return unavailable;
      if (report.candidateFeedbackState === 'ready') {
        const content = candidateFeedbackContentSchema.safeParse(report.candidateFeedback);
        return content.success ? { view: { state: 'ready', feedback: content.data } } : unavailable;
      }
      if (report.candidateFeedbackState === 'pending') {
        return { view: { state: 'preparing', feedback: null } };
      }
      if (report.candidateFeedbackState === 'none' && report.narrative !== null) {
        // La empresa lo activó después del informe: se genera una sola vez (none -> pending).
        const version = report.version + 1;
        const moved = await tx.report.updateMany({
          where: { id: report.id, candidateFeedbackState: 'none', version: report.version },
          data: { candidateFeedbackState: 'pending', version },
        });
        if (moved.count === 1) {
          return {
            view: { state: 'preparing', feedback: null },
            enqueue: { reportId: report.id, attempt: report.attempt, version },
          };
        }
      }
      return unavailable;
    });
    if (result === null) throw unauthorized('Invalid or expired link');
    if (result.enqueue !== undefined) {
      await this.processor.enqueueFeedback(
        claims.orgId,
        result.enqueue.reportId,
        result.enqueue.attempt,
        result.enqueue.version,
      );
    }
    return result.view;
  }

  async dataDeletionStatus(claims: CandidateClaims): Promise<DataDeletionStatus> {
    const interview = await this.db.asOrg(claims.orgId, (tx) => loadCandidateInterview(tx, claims));
    if (interview === null) throw unauthorized('Invalid or expired link');
    return deletionStatus(interview);
  }

  /**
   * "Borrar mis datos": registra el pedido (AuditLog), cierra la entrevista si seguía abierta
   * (CANCELLED) y programa de inmediato la misma purga que la retención. Idempotente.
   */
  async requestDataDeletion(
    claims: CandidateClaims,
    confirmation: DataDeletionRequest,
  ): Promise<DataDeletionStatus> {
    // Confirmación explícita (el pipe ya la validó en lista blanca; se revisa otra vez aquí).
    if (!dataDeletionRequestSchema.safeParse(confirmation).success) {
      throw badRequest('Confirmation required');
    }
    const result = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadCandidateInterview(tx, claims);
      if (interview === null) return null;
      if (interview.dataDeletionRequestedAt !== null || interview.dataPurgedAt !== null) {
        return { status: deletionStatus(interview), schedule: interview.dataPurgedAt === null };
      }
      const now = new Date();
      const cancel = !isTerminalStatus(interview.status);
      if (cancel) assertTransition(interview.status, 'CANCELLED');
      const updated = await tx.interview.updateMany({
        where: { id: interview.id, dataDeletionRequestedAt: null, status: interview.status },
        data: { dataDeletionRequestedAt: now, ...(cancel ? { status: 'CANCELLED' } : {}) },
      });
      if (updated.count !== 1) throw conflict('The interview changed, try again');
      await audit(tx, {
        organizationId: claims.orgId,
        actorId: null,
        action: 'interview.data_deletion_requested',
        targetType: 'Interview',
        targetId: interview.id,
        before: { status: interview.status },
        after: { status: cancel ? 'CANCELLED' : interview.status, source: 'candidate' },
      });
      // Sus enlaces compartidos del informe mueren de inmediato (no esperan a la purga).
      await tx.reportShare.deleteMany({ where: { interviewId: interview.id } });
      return {
        status: deletionStatus({ dataDeletionRequestedAt: now, dataPurgedAt: null }),
        schedule: true,
      };
    });
    if (result === null) throw unauthorized('Invalid or expired link');
    if (result.schedule) await this.retention.schedulePurge(claims.orgId, claims.interviewId);
    return result.status;
  }
}
