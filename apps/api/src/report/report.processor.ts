import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AiError } from '@hiremind/ai';
import {
  allowedVerdicts,
  assertTransition,
  buildReportJobSchema,
  candidateFeedbackOutputSchema,
  reportNarrativeSchema,
  REPORT_MIN_EVIDENCE,
  verdictOutputSchema,
  verdictSchema,
  type BuildReportJob,
  type CandidateFeedbackContent,
  type Language,
  type ReportEvidenceRef,
  type ReportNarrative,
  type ReportReviewReason,
  type Verdict,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import { DbService, type Tx } from '../db/db.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { JobQueue } from '../queue/job-queue.js';
import { ReportAi } from './report-ai.js';
import { loadInterviewForReport, storedParts, type InterviewForReport } from './report-data.js';
import { evidenceKey, verifyNarrative } from './report-evidence.js';
import { carryAdjustments, computeParts, resolveVerdict, withTotals } from './report-scoring.js';

export const BUILD_REPORT_JOB = 'build_report';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/build-report. */
export const BUILD_REPORT_ROUTE = 'build-report';
export const CANDIDATE_FEEDBACK_JOB = 'candidate_feedback';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/generate-candidate-feedback. */
export const CANDIDATE_FEEDBACK_ROUTE = 'generate-candidate-feedback';
export const BUILD_REPORT_ATTEMPTS = 3;
/** Lease de una ejecución del job (otra ejecución concurrente no hace nada). */
export const REPORT_LEASE_MS = 5 * 60_000;
/** Al completarse, el link del candidato vale al menos estos días más (resumen y "borrar mis datos"). */
export const COMPLETED_LINK_ACCESS_DAYS = 30;

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

/** Palabras del veredicto y números: nunca llegan al candidato. */
const FORBIDDEN_FEEDBACK =
  /\d|%|\b(hire|hired|hiring|reject\w*|offer|next round|pass(ed)?|fail(ed)?|verdict|score|contrat\w*|rechaz\w*|avanz\w*|oferta|veredicto|puntaje|aprob\w*|reprob\w*)\b/iu;

const DEFAULT_CLOSING: Record<Language, string> = {
  es: 'Gracias por tu tiempo y por compartir tu forma de trabajar.',
  en: 'Thank you for your time and for sharing how you work.',
};

/**
 * Informe de F7: crea el Report cuando la entrevista termina de evaluarse, arma el puntaje
 * determinista, pide la narrativa (`verdict@1`), verifica cada enlace de evidencia, deja el
 * informe READY y cierra la entrevista (EVALUATING -> COMPLETED). También genera el resumen para
 * el candidato (`candidate-feedback@1`) si la empresa lo activó.
 */
@Injectable()
export class ReportProcessor implements OnModuleInit {
  private readonly logger = new Logger('Report');

  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly ai: ReportAi,
  ) {}

  onModuleInit(): void {
    this.queue.register<BuildReportJob>({
      name: BUILD_REPORT_JOB,
      route: BUILD_REPORT_ROUTE,
      schema: buildReportJobSchema,
      attempts: BUILD_REPORT_ATTEMPTS,
      handle: (job) => this.build(job),
      // Las fallas de IA se manejan dentro (informe READY sin narrativa); lo demás es transitorio.
      isRetryable: () => true,
      onFailure: (job, error) => this.markFailed(job, error),
    });
    this.queue.register<BuildReportJob>({
      name: CANDIDATE_FEEDBACK_JOB,
      route: CANDIDATE_FEEDBACK_ROUTE,
      schema: buildReportJobSchema,
      attempts: 2,
      handle: (job) => this.feedback(job),
      isRetryable: (error) => !(error instanceof AiError),
      onFailure: (job) => this.markFeedbackFailed(job),
    });
  }

  enqueueBuild(organizationId: string, reportId: string, attempt: number): Promise<void> {
    return this.queue.enqueue(
      BUILD_REPORT_JOB,
      { organizationId, reportId, attempt } satisfies BuildReportJob,
      { dedupeKey: `report-${reportId}-${String(attempt)}` },
    );
  }

  enqueueFeedback(
    organizationId: string,
    reportId: string,
    attempt: number,
    version: number,
  ): Promise<void> {
    return this.queue.enqueue(
      CANDIDATE_FEEDBACK_JOB,
      { organizationId, reportId, attempt } satisfies BuildReportJob,
      { dedupeKey: `feedback-${reportId}-${String(attempt)}-${String(version)}` },
    );
  }

  /**
   * Crea el informe si la entrevista está en EVALUATING y todas sus partes terminaron (ninguna
   * ronda en curso o evaluándose, la defensa EVALUATED o FAILED). Idempotente: si ya existe y
   * sigue pendiente, solo vuelve a encolar (misma clave de deduplicación).
   */
  async ensureReport(organizationId: string, interviewId: string): Promise<void> {
    const created = await this.db.asOrg(organizationId, async (tx) => {
      const interview = await tx.interview.findUnique({
        where: { id: interviewId },
        select: {
          status: true,
          job: { select: { evaluationMode: true } },
          rounds: { select: { type: true, status: true } },
          grade: { select: { status: true } },
          report: { select: { id: true, status: true, attempt: true } },
        },
      });
      if (interview?.status !== 'EVALUATING') return null;
      if (interview.report !== null) {
        return interview.report.status === 'PENDING' ? interview.report : null;
      }
      const busy = interview.rounds.some((r) =>
        ['IN_PROGRESS', 'COMPLETED', 'EVALUATING'].includes(r.status),
      );
      // La última ronda del modo de la vacante: la defensa (CHALLENGE) o la entrevista técnica.
      const lastType =
        interview.job.evaluationMode === 'TECHNICAL_INTERVIEW' ? 'TECHNICAL' : 'DEFENSE';
      const last = interview.rounds.find((r) => r.type === lastType);
      const gradeBusy =
        interview.grade?.status === 'PENDING' || interview.grade?.status === 'RUNNING';
      if (busy || gradeBusy || last === undefined) return null;
      if (last.status !== 'EVALUATED' && last.status !== 'FAILED') return null;
      const report = await tx.report.create({
        data: { organizationId, interviewId },
        select: { id: true, status: true, attempt: true },
      });
      await audit(tx, {
        organizationId,
        actorId: null,
        action: 'report.created',
        targetType: 'Interview',
        targetId: interviewId,
        after: { reportId: report.id },
      });
      return report;
    });
    if (created !== null) await this.enqueueBuild(organizationId, created.id, created.attempt);
  }

  // -------------------------------------------------------------------------------------------
  // build-report
  // -------------------------------------------------------------------------------------------

  async build(job: BuildReportJob): Promise<void> {
    const now = new Date();
    const ctx = await this.db.asOrg(job.organizationId, async (tx) => {
      const claimed = await tx.report.updateMany({
        where: {
          id: job.reportId,
          attempt: job.attempt,
          status: { in: ['PENDING', 'GENERATING'] },
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
        },
        data: { status: 'GENERATING', leaseUntil: new Date(now.getTime() + REPORT_LEASE_MS) },
      });
      if (claimed.count !== 1) return null;
      const report = await tx.report.findUniqueOrThrow({
        where: { id: job.reportId },
        select: { interviewId: true, parts: true, verdict: true, verdictAdjusted: true },
      });
      const interview = await loadInterviewForReport(tx, report.interviewId);
      if (interview === null) return null;
      const human = verdictSchema.safeParse(report.verdict);
      return {
        interview,
        previousParts: storedParts(report.parts),
        verdictAdjusted: report.verdictAdjusted,
        humanVerdict: human.success ? human.data : null,
      };
    });
    if (ctx === null) return;
    const { interview } = ctx;

    const totals = withTotals(
      carryAdjustments(
        computeParts({
          evaluationMode: interview.job.evaluationMode,
          weights: interview.weights,
          technicalWeights: interview.technicalWeights,
          technicalScore: interview.technicalScore,
          template: interview.template,
          behavioralScore: interview.behavioralScore,
          defenseScore: interview.defenseScore,
          gradeParts: interview.gradeParts,
        }),
        ctx.previousParts,
      ),
    );

    const reasons: ReportReviewReason[] = [];
    let narrative: ReportNarrative | null = null;
    let proposed: Verdict | null = null;
    let narrativeError: string | null = null;
    let meta: { promptRef: string | null; provider: string | null; model: string | null } = {
      promptRef: null,
      provider: null,
      model: null,
    };
    let discarded = 0;
    const correlationId = `report:${job.reportId}:${String(job.attempt)}`;

    if (totals.score !== null) {
      try {
        const result = await this.ai.verdict(
          {
            language: interview.job.language,
            job: {
              title: interview.job.title,
              level: interview.job.level,
              category: interview.job.category,
              template: interview.template,
              evaluationMode: interview.job.evaluationMode,
            },
            score: totals.score,
            allowedVerdicts: allowedVerdicts(totals.score),
            parts: totals.parts.map((p) => ({
              key: p.key,
              weight: p.weight,
              score: p.score,
              status: p.status,
            })),
            summaries: interview.summaries,
            catalog: {
              behavioralSegments: interview.catalog.behavioral.map((s) => ({
                index: s.index,
                text: s.text,
              })),
              defenseSegments: interview.catalog.defense.map((s) => ({
                index: s.index,
                text: s.text,
              })),
              technicalSegments: interview.catalog.technical.map((s) => ({
                index: s.index,
                text: s.text,
              })),
              testCriteria: interview.catalog.tests,
              reviewComments: interview.catalog.comments,
              rubricCriteria: interview.catalog.rubric,
              qaBugs: interview.catalog.qaBugs,
            },
            fullCatalog: interview.catalog,
          },
          { organizationId: job.organizationId, correlationId, interviewId: interview.id },
        );
        meta = { promptRef: result.promptRef, provider: result.provider, model: result.model };
        const parsed = verdictOutputSchema.safeParse(result.data);
        if (!parsed.success) throw new AiError('invalid_output', 'Verdict failed validation');
        const verified = verifyNarrative(parsed.data, interview.catalog);
        discarded = verified.discarded;
        narrative = {
          justification: verified.justification,
          strengths: verified.strengths,
          concerns: verified.concerns,
        };
        if (verified.verifiedLinks < REPORT_MIN_EVIDENCE) reasons.push('insufficient_evidence');
        else proposed = parsed.data.verdict;
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        narrativeError = error.code;
        reasons.push('ai_unavailable');
      }
    }

    const verdict = resolveVerdict({
      score: totals.score,
      proposed,
      clampedBefore: false,
      humanVerdict: ctx.humanVerdict,
      verdictAdjusted: ctx.verdictAdjusted,
      reasons,
      missingParts: totals.missingParts,
      partialGrade: interview.gradePartial,
    });

    const aiCalls = await this.db.asOrg(job.organizationId, (tx) =>
      tx.aiCall.findMany({ where: { correlationId }, select: { id: true } }),
    );

    const saved = await this.db.asOrg(job.organizationId, async (tx) => {
      const updated = await tx.report.updateMany({
        where: { id: job.reportId, attempt: job.attempt, status: 'GENERATING' },
        data: {
          status: 'READY',
          version: { increment: 1 },
          parts: totals.parts,
          computedScore: totals.computedScore,
          score: totals.score,
          renormalized: totals.renormalized,
          missingParts: totals.missingParts,
          aiVerdict: verdict.aiVerdict,
          verdict: verdict.verdict,
          verdictAdjusted: verdict.verdictAdjusted,
          verdictClamped: verdict.verdictClamped,
          needsHumanReview: verdict.needsHumanReview,
          reviewReasons: verdict.reviewReasons,
          narrative: narrative ?? Prisma.DbNull,
          narrativeError,
          promptRef: meta.promptRef,
          provider: meta.provider,
          model: meta.model,
          aiCallIds: aiCalls.map((c) => c.id),
          discardedEvidence: discarded,
          failureReason: null,
          leaseUntil: null,
          generatedAt: new Date(),
          // La narrativa cambió: el resumen para el candidato se rehace si la empresa lo usa.
          candidateFeedback: Prisma.DbNull,
          candidateFeedbackState:
            interview.candidateFeedbackEnabled && narrative !== null ? 'pending' : 'none',
          candidateFeedbackRef: null,
        },
      });
      if (updated.count !== 1) return null;
      await this.complete(tx, job.organizationId, interview);
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'report.ready',
        targetType: 'Interview',
        targetId: interview.id,
        after: {
          reportId: job.reportId,
          attempt: job.attempt,
          score: totals.score,
          verdict: verdict.verdict,
          needsHumanReview: verdict.needsHumanReview,
          reviewReasons: verdict.reviewReasons,
          discardedEvidence: discarded,
          promptRef: meta.promptRef,
          model: meta.model,
        },
      });
      await notifyInterview(tx, {
        organizationId: job.organizationId,
        interviewId: interview.id,
        type: 'REPORT_READY',
      });
      return tx.report.findUniqueOrThrow({
        where: { id: job.reportId },
        select: { version: true, candidateFeedbackState: true },
      });
    });
    if (saved?.candidateFeedbackState === 'pending') {
      await this.enqueueFeedback(job.organizationId, job.reportId, job.attempt, saved.version);
    }
  }

  /** EVALUATING -> COMPLETED y el link del candidato queda abierto un tiempo para el cierre. */
  private async complete(tx: Tx, organizationId: string, interview: InterviewForReport) {
    if (interview.status !== 'EVALUATING') return;
    assertTransition('EVALUATING', 'COMPLETED');
    const row = await tx.interview.findUniqueOrThrow({
      where: { id: interview.id },
      select: { linkExpiresAt: true },
    });
    const access = new Date(Date.now() + COMPLETED_LINK_ACCESS_DAYS * 86_400_000);
    const moved = await tx.interview.updateMany({
      where: { id: interview.id, status: 'EVALUATING' },
      data: {
        status: 'COMPLETED',
        linkExpiresAt: row.linkExpiresAt > access ? row.linkExpiresAt : access,
      },
    });
    if (moved.count === 1) {
      await audit(tx, {
        organizationId,
        actorId: null,
        action: 'interview.completed',
        targetType: 'Interview',
        targetId: interview.id,
        before: { status: 'EVALUATING' },
        after: { status: 'COMPLETED' },
      });
    }
  }

  private async markFailed(job: BuildReportJob, error: unknown): Promise<void> {
    const reason = error instanceof AiError ? error.code : 'internal_error';
    this.logger.warn(`Report build failed (${errorName(error)})`);
    await this.db.asOrg(job.organizationId, async (tx) => {
      const updated = await tx.report.updateMany({
        where: {
          id: job.reportId,
          attempt: job.attempt,
          status: { in: ['PENDING', 'GENERATING'] },
        },
        data: {
          status: 'FAILED',
          failureReason: reason,
          leaseUntil: null,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return;
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'report.failed',
        targetType: 'Report',
        targetId: job.reportId,
        after: { attempt: job.attempt, reason },
      });
      const report = await tx.report.findUnique({
        where: { id: job.reportId },
        select: { interviewId: true },
      });
      if (report !== null) {
        await notifyInterview(tx, {
          organizationId: job.organizationId,
          interviewId: report.interviewId,
          type: 'EVALUATION_FAILED',
          stage: 'report',
        });
      }
    });
  }

  // -------------------------------------------------------------------------------------------
  // generate-candidate-feedback
  // -------------------------------------------------------------------------------------------

  async feedback(job: BuildReportJob): Promise<void> {
    const ctx = await this.db.asOrg(job.organizationId, async (tx) => {
      const report = await tx.report.findUnique({
        where: { id: job.reportId },
        select: {
          attempt: true,
          status: true,
          interviewId: true,
          narrative: true,
          candidateFeedbackState: true,
          organization: { select: { candidateFeedback: true } },
          interview: {
            select: {
              dataPurgedAt: true,
              candidate: { select: { name: true } },
              job: { select: { title: true, language: true } },
            },
          },
        },
      });
      if (report?.attempt !== job.attempt || report.status !== 'READY') return null;
      if (report.candidateFeedbackState !== 'pending') return null;
      const narrative = reportNarrativeSchema.safeParse(report.narrative);
      if (
        !report.organization.candidateFeedback ||
        !narrative.success ||
        report.interview.dataPurgedAt !== null
      ) {
        await tx.report.updateMany({
          where: { id: job.reportId, candidateFeedbackState: 'pending' },
          data: {
            candidateFeedbackState: report.organization.candidateFeedback ? 'failed' : 'none',
          },
        });
        return null;
      }
      return {
        interviewId: report.interviewId,
        narrative: narrative.data,
        language: report.interview.job.language,
        jobTitle: report.interview.job.title,
        firstName: report.interview.candidate.name.trim().split(/\s+/)[0] ?? '',
      };
    });
    if (ctx === null) return;
    const refs = (findings: ReportNarrative['strengths']) =>
      findings.map((f) => ({
        title: f.title,
        detail: f.detail,
        evidence: f.evidence.map((e) => e.ref),
      }));
    const allowed = new Set(
      [...ctx.narrative.strengths, ...ctx.narrative.concerns].flatMap((f) =>
        f.evidence.map((e) => evidenceKey(e.ref)),
      ),
    );
    const result = await this.ai.feedback(
      {
        language: ctx.language,
        candidateFirstName: ctx.firstName,
        jobTitle: ctx.jobTitle,
        strengths: refs(ctx.narrative.strengths),
        concerns: refs(ctx.narrative.concerns),
      },
      {
        organizationId: job.organizationId,
        correlationId: `feedback:${job.reportId}`,
        interviewId: ctx.interviewId,
      },
    );
    const parsed = candidateFeedbackOutputSchema.safeParse(result.data);
    if (!parsed.success) throw new AiError('invalid_output', 'Feedback failed validation');
    // Misma disciplina de evidencia: cada ítem cita un enlace verificado del informe. Y nada de
    // números ni lenguaje de veredicto hacia el candidato.
    const keep = (items: CandidateFeedbackOutputItems) =>
      items
        .filter((item) => item.evidence.some((ref) => allowed.has(evidenceKey(ref))))
        .map((item) => item.text.trim())
        .filter((text) => !FORBIDDEN_FEEDBACK.test(text));
    const strengths = keep(parsed.data.strengths);
    const growthAreas = keep(parsed.data.growthAreas);
    const closing = FORBIDDEN_FEEDBACK.test(parsed.data.closing)
      ? DEFAULT_CLOSING[ctx.language]
      : parsed.data.closing.trim();
    const ok = strengths.length > 0;
    const content: CandidateFeedbackContent = {
      language: ctx.language,
      strengths,
      growthAreas,
      closing,
      generatedAt: new Date().toISOString(),
    };
    await this.db.asOrg(job.organizationId, async (tx) => {
      const updated = await tx.report.updateMany({
        where: { id: job.reportId, attempt: job.attempt, candidateFeedbackState: 'pending' },
        data: ok
          ? {
              candidateFeedback: content,
              candidateFeedbackState: 'ready',
              candidateFeedbackRef: result.promptRef,
              version: { increment: 1 },
            }
          : { candidateFeedbackState: 'failed', version: { increment: 1 } },
      });
      if (updated.count !== 1) return;
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: ok ? 'report.candidate_feedback_ready' : 'report.candidate_feedback_failed',
        targetType: 'Report',
        targetId: job.reportId,
        after: {
          promptRef: result.promptRef,
          strengths: strengths.length,
          growthAreas: growthAreas.length,
        },
      });
    });
  }

  private async markFeedbackFailed(job: BuildReportJob): Promise<void> {
    await this.db.asOrg(job.organizationId, (tx) =>
      tx.report.updateMany({
        where: { id: job.reportId, attempt: job.attempt, candidateFeedbackState: 'pending' },
        data: { candidateFeedbackState: 'failed', version: { increment: 1 } },
      }),
    );
  }
}

type CandidateFeedbackOutputItems = {
  text: string;
  evidence: ReportEvidenceRef[];
}[];
