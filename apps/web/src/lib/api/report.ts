import {
  candidateFeedbackViewSchema,
  DATA_DELETION_CONFIRMATION,
  dataDeletionStatusSchema,
  jobCandidateComparisonSchema,
  jobComparisonSchema,
  privacySettingsSchema,
  reportAdjustmentListSchema,
  reportViewSchema,
  type CandidateFeedbackView,
  type DataDeletionStatus,
  type JobCandidateComparison,
  type JobComparison,
  type PrivacySettings,
  type ReportAdjustmentList,
  type ReportAdjustmentRequest,
  type ReportView,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

const seg = encodeURIComponent;

/**
 * Endpoints de F7 · informe y cierre (packages/shared/src/report.ts). Reclutador (OWNER o
 * RECRUITER); los ajustes de privacidad solo los guarda el OWNER.
 */
export function createReportApi(client: ApiClient = apiClient) {
  const base = (orgId: string, interviewId: string) =>
    `/orgs/${seg(orgId)}/interviews/${seg(interviewId)}/report`;
  return {
    /** Informe (404 si todavía no existe). */
    get(orgId: string, interviewId: string, signal?: AbortSignal): Promise<ReportView> {
      return client.json(base(orgId, interviewId), { schema: reportViewSchema, signal });
    },
    /** Ajuste manual con `version` (409 si cambió o el informe no está READY). */
    adjust(orgId: string, interviewId: string, body: ReportAdjustmentRequest): Promise<ReportView> {
      return client.json(`${base(orgId, interviewId)}/adjustments`, {
        method: 'POST',
        body,
        schema: reportViewSchema,
      });
    },
    /** Historial de ajustes (más reciente primero). */
    adjustments(
      orgId: string,
      interviewId: string,
      signal?: AbortSignal,
    ): Promise<ReportAdjustmentList> {
      return client.json(`${base(orgId, interviewId)}/adjustments`, {
        schema: reportAdjustmentListSchema,
        signal,
      });
    },
    /** Rehace la narrativa (202). 409 si no está READY/FAILED; 429 por el límite de la empresa. */
    regenerate(orgId: string, interviewId: string): Promise<ReportView> {
      return client.json(`${base(orgId, interviewId)}/regenerate`, {
        method: 'POST',
        schema: reportViewSchema,
      });
    },
    /** PDF generado en el servidor (409 si no está READY, 429 por límite). */
    pdf(orgId: string, interviewId: string): Promise<Blob> {
      return client.blob(`${base(orgId, interviewId)}/pdf`, { accept: 'application/pdf' });
    },
    /** Comparador de candidatos de una vacante. */
    comparison(orgId: string, jobId: string, signal?: AbortSignal): Promise<JobComparison> {
      return client.json(`/orgs/${seg(orgId)}/jobs/${seg(jobId)}/comparison`, {
        schema: jobComparisonSchema,
        signal,
      });
    },
    /** Comparar lado a lado: entrevistas con informe READY y lo ya calculado (sin IA). */
    compare(orgId: string, jobId: string, signal?: AbortSignal): Promise<JobCandidateComparison> {
      return client.json(`/orgs/${seg(orgId)}/jobs/${seg(jobId)}/compare`, {
        schema: jobCandidateComparisonSchema,
        signal,
      });
    },
    privacy(orgId: string, signal?: AbortSignal): Promise<PrivacySettings> {
      return client.json(`/orgs/${seg(orgId)}/settings/privacy`, {
        schema: privacySettingsSchema,
        signal,
      });
    },
    /** Solo OWNER. Body estricto: exactamente los dos campos del contrato. */
    savePrivacy(orgId: string, settings: PrivacySettings): Promise<PrivacySettings> {
      return client.json(`/orgs/${seg(orgId)}/settings/privacy`, {
        method: 'PUT',
        body: {
          retentionDays: settings.retentionDays,
          candidateFeedback: settings.candidateFeedback,
        },
        schema: privacySettingsSchema,
      });
    },
  };
}

/** Candidato (cookie hm_cs, sin refresh: un 401 es definitivo). */
export function createCandidateClosingApi(client: ApiClient = apiClient) {
  return {
    feedback(signal?: AbortSignal): Promise<CandidateFeedbackView> {
      return client.json('/candidate/feedback', {
        schema: candidateFeedbackViewSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    deletionStatus(signal?: AbortSignal): Promise<DataDeletionStatus> {
      return client.json('/candidate/data-deletion', {
        schema: dataDeletionStatusSchema,
        refreshOnUnauthorized: false,
        signal,
      });
    },
    /** Idempotente (202). La palabra de confirmación sale del contrato, nunca de lo tecleado. */
    requestDeletion(): Promise<DataDeletionStatus> {
      return client.json('/candidate/data-deletion', {
        method: 'POST',
        body: { confirm: DATA_DELETION_CONFIRMATION },
        schema: dataDeletionStatusSchema,
        refreshOnUnauthorized: false,
      });
    },
  };
}

export type ReportApi = ReturnType<typeof createReportApi>;
export const reportApi = createReportApi();
export const candidateClosingApi = createCandidateClosingApi();
