import { Injectable } from '@nestjs/common';
import {
  REPORT_SHARE_HISTORY,
  REPORT_SHARE_MAX_ACTIVE,
  reportShareTokenSchema,
  type ReportShare,
  type ReportShareCreated,
  type ReportShareCreateRequest,
  type ReportShareList,
  type HiringDecision,
  type ReportView,
  type SharedReportView,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import { conflict, notFound } from '../common/api-error.js';
import { DbService } from '../db/db.service.js';
import { orgOpenForCandidates } from '../platform/org-policy.service.js';
import { findReport, toReportView } from './report.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Enlaces vencidos o revocados hace más de esto se borran al crear uno nuevo (higiene). */
const STALE_SHARE_DAYS = 30;

/** El mismo 404 para todo enlace que no se puede abrir: sin pistas para enumerar tokens. */
export const linkNotAvailable = () => notFound('Link not available');
const reportNotFound = () => notFound('Report not found');

const shareSelect = {
  id: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
  lastViewedAt: true,
  viewCount: true,
  includeDecision: true,
} as const;

interface ShareRow {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastViewedAt: Date | null;
  viewCount: number;
  includeDecision: boolean;
}

/** Fila -> vista del reclutador (sin hash ni token). */
export function toReportShare(row: ShareRow, now: Date): ReportShare {
  return {
    id: row.id,
    status:
      row.revokedAt !== null
        ? 'revoked'
        : row.expiresAt.getTime() <= now.getTime()
          ? 'expired'
          : 'active',
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
    viewCount: row.viewCount,
    includeDecision: row.includeDecision,
  };
}

/**
 * Informe del reclutador -> lo que ve quien abre el enlace: solo el nombre del candidato, el
 * contenido del informe y, si el enlace lo incluye, la decisión de contratación con su fecha; nada
 * interno (ids, modelo, prompt, ajustes, resumen al candidato, motivo de la decisión ni quién
 * decidió).
 */
export function toSharedReportView(
  view: ReportView,
  organizationName: string,
  expiresAt: Date,
  /**
   * Solo la decisión y su fecha (nunca el motivo interno ni quién decidió), y solo si el enlace se
   * creó con includeDecision; si no, la página no revela el resultado.
   */
  hiring: { decision: HiringDecision; decidedAt: Date | null; include: boolean },
): SharedReportView {
  const decision: HiringDecision = hiring.include ? hiring.decision : 'PENDING';
  return {
    language: view.language,
    template: view.template,
    evaluationMode: view.evaluationMode,
    organizationName,
    candidate: { name: view.candidate.name },
    job: { title: view.job.title, level: view.job.level },
    parts: view.parts,
    score: view.score,
    renormalized: view.renormalized,
    missingParts: view.missingParts,
    verdict: view.verdict,
    needsHumanReview: view.needsHumanReview,
    narrative: view.narrative,
    generatedAt: view.generatedAt,
    decision,
    decidedAt: decision === 'PENDING' ? null : (hiring.decidedAt?.toISOString() ?? null),
    expiresAt: expiresAt.toISOString(),
  };
}

@Injectable()
export class ReportShareService {
  constructor(private readonly db: DbService) {}

  /**
   * Crea un enlace de solo lectura. El token (32 bytes aleatorios) solo vive en esta respuesta;
   * la base guarda su SHA-256. Exige el informe READY y que el candidato no haya pedido borrar
   * sus datos.
   */
  async create(
    auth: AuthContext,
    interviewId: string,
    input: ReportShareCreateRequest,
  ): Promise<ReportShareCreated> {
    const now = new Date();
    const token = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + input.expiresInDays * DAY_MS);
    const row = await this.db.tenant(async (tx) => {
      const report = await tx.report.findUnique({
        where: { interviewId },
        select: {
          id: true,
          status: true,
          interview: { select: { dataDeletionRequestedAt: true, dataPurgedAt: true } },
        },
      });
      if (report === null) throw reportNotFound();
      if (report.status !== 'READY') throw conflict('The report is not ready');
      if (
        report.interview.dataDeletionRequestedAt !== null ||
        report.interview.dataPurgedAt !== null
      ) {
        throw conflict('The candidate asked to delete their data');
      }
      const stale = new Date(now.getTime() - STALE_SHARE_DAYS * DAY_MS);
      await tx.reportShare.deleteMany({
        where: { interviewId, OR: [{ expiresAt: { lt: stale } }, { revokedAt: { lt: stale } }] },
      });
      const active = await tx.reportShare.count({
        where: { interviewId, revokedAt: null, expiresAt: { gt: now } },
      });
      if (active >= REPORT_SHARE_MAX_ACTIVE) throw conflict('Too many active links');
      const share = await tx.reportShare.create({
        data: {
          organizationId: auth.orgId,
          interviewId,
          tokenHash: hashToken(token),
          createdById: auth.userId,
          createdAt: now,
          expiresAt,
          includeDecision: input.includeDecision,
        },
        select: shareSelect,
      });
      // Sin token ni hash en la bitácora.
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'report.share_created',
        targetType: 'ReportShare',
        targetId: share.id,
        after: {
          interviewId,
          reportId: report.id,
          expiresInDays: input.expiresInDays,
          expiresAt: expiresAt.toISOString(),
          includeDecision: input.includeDecision,
        },
      });
      return share;
    });
    return { ...toReportShare(row, now), token };
  }

  async list(interviewId: string): Promise<ReportShareList> {
    const now = new Date();
    const rows = await this.db.tenant(async (tx) => {
      const report = await tx.report.findUnique({ where: { interviewId }, select: { id: true } });
      if (report === null) return null;
      return tx.reportShare.findMany({
        where: { interviewId },
        orderBy: { createdAt: 'desc' },
        take: REPORT_SHARE_HISTORY,
        select: shareSelect,
      });
    });
    if (rows === null) throw reportNotFound();
    return { items: rows.map((r) => toReportShare(r, now)) };
  }

  /** Revoca un enlace (idempotente: revocar uno ya revocado no hace nada). */
  async revoke(auth: AuthContext, interviewId: string, shareId: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const share = await tx.reportShare.findFirst({
        where: { id: shareId, interviewId },
        select: { id: true, revokedAt: true, expiresAt: true },
      });
      if (share === null) throw notFound('Share link not found');
      if (share.revokedAt !== null) return;
      const now = new Date();
      await tx.reportShare.updateMany({
        where: { id: share.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'report.share_revoked',
        targetType: 'ReportShare',
        targetId: share.id,
        before: { revokedAt: null, expiresAt: share.expiresAt.toISOString() },
        after: { interviewId, revokedAt: now.toISOString() },
      });
    });
  }

  /**
   * Vista pública por token. Todo lo que no se puede abrir (formato, desconocido, vencido,
   * revocado, empresa cerrada, informe no listo, datos del candidato borrados) da el MISMO 404.
   * Cuenta el acceso sin guardar IP ni datos de quien abre.
   */
  async view(rawToken: string): Promise<SharedReportView> {
    const parsed = reportShareTokenSchema.safeParse(rawToken);
    if (!parsed.success) throw linkNotAvailable();
    const tokenHash = hashToken(parsed.data);
    const now = new Date();
    const result = await this.db.authFlow(async (tx, ctx) => {
      // RLS: sin empresa en contexto, solo la fila cuyo hash coincide exactamente.
      await ctx.set({ lookupHash: tokenHash });
      const share = await tx.reportShare.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          organizationId: true,
          interviewId: true,
          expiresAt: true,
          revokedAt: true,
          includeDecision: true,
        },
      });
      if (share === null || share.revokedAt !== null || share.expiresAt <= now) return null;
      await ctx.set({ lookupHash: undefined, orgId: share.organizationId });
      const org = await tx.organization.findUnique({
        where: { id: share.organizationId },
        select: { name: true, suspendedAt: true, isDemo: true, demoExpiresAt: true },
      });
      if (org === null || !orgOpenForCandidates(org, now)) return null;
      const interview = await tx.interview.findUnique({
        where: { id: share.interviewId },
        // Decisión y fecha para la página pública; el motivo y quién decidió no se leen.
        select: {
          dataDeletionRequestedAt: true,
          dataPurgedAt: true,
          decision: true,
          decidedAt: true,
        },
      });
      if (
        interview === null ||
        interview.dataDeletionRequestedAt !== null ||
        interview.dataPurgedAt !== null
      ) {
        return null;
      }
      const report = await findReport(tx, share.interviewId);
      if (report?.status !== 'READY') return null;
      await tx.reportShare.updateMany({
        where: { id: share.id, revokedAt: null },
        data: { lastViewedAt: now, viewCount: { increment: 1 } },
      });
      return toSharedReportView(toReportView(report), org.name, share.expiresAt, {
        decision: interview.decision,
        decidedAt: interview.decidedAt,
        include: share.includeDecision,
      });
    });
    if (result === null) throw linkNotAvailable();
    return result;
  }
}
