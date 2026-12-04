import {
  candidateCaseSchema,
  caseEvidenceViewSchema,
  draftSavedResponseSchema,
  signedUrlSchema,
  type AccountingCaseAnswers,
  type AccountingCaseAnswersDraft,
  type AuditCaseAnswers,
  type AuditCaseAnswersDraft,
  type CandidateCase,
  type CaseEvidenceView,
  type SignedUrl,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';
import { deliverableErrorKind, type DeliverableErrorKind } from './deliverable';
import { ApiError, isApiError, toApiError } from './errors';

const BASE = '/api/v1';
const EVIDENCE_PATH = '/candidate/case/evidence';

type Progress = (fraction: number) => void;

/**
 * Sube el Excel de evidencia con XMLHttpRequest para tener progreso real (fetch no lo da al subir).
 * Misma política que el cliente: mismo origen, cookie hm_cs, respuesta validada con el contrato.
 */
function uploadWithProgress(form: FormData, onProgress: Progress): Promise<CaseEvidenceView> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}${EVIDENCE_PATH}`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onerror = () => {
      reject(new ApiError('network', 0, 'Network request failed'));
    };
    xhr.onabort = () => {
      reject(new DOMException('Aborted', 'AbortError'));
    };
    xhr.onload = () => {
      const response = new Response(xhr.responseText || null, {
        status: xhr.status,
        headers: { 'Content-Type': 'application/json' },
      });
      if (xhr.status < 200 || xhr.status >= 300) {
        void toApiError(response).then(reject);
        return;
      }
      let body: unknown;
      try {
        body = JSON.parse(xhr.responseText) as unknown;
      } catch {
        reject(new ApiError('invalid_response', xhr.status, 'Response is not JSON'));
        return;
      }
      const parsed = caseEvidenceViewSchema.safeParse(body);
      if (!parsed.success) {
        reject(new ApiError('invalid_response', xhr.status, 'Response does not match contract'));
        return;
      }
      onProgress(1);
      resolve(parsed.data);
    };
    xhr.send(form);
  });
}

/**
 * F4.5b · reto CASE del candidato (contabilidad y auditoría, prueba en Excel). Cookie hm_cs sin
 * refresh. Rutas en packages/shared/src/cases.ts.
 */
export function createCaseApi(client: ApiClient = apiClient) {
  const opts = { refreshOnUnauthorized: false } as const;
  return {
    /** 404 si la vacante no tiene reto CASE (o aún no hay ronda). */
    current(signal?: AbortSignal): Promise<CandidateCase> {
      return client.json('/candidate/case', { ...opts, schema: candidateCaseSchema, signal });
    },
    /** Arranca el reloj (idempotente; 409 si aún no puede). */
    start(): Promise<CandidateCase> {
      return client.json('/candidate/case/start', {
        ...opts,
        method: 'POST',
        schema: candidateCaseSchema,
      });
    },
    /** URL firmada y corta del Excel del caso. 409 si no inició. */
    workbook(): Promise<SignedUrl> {
      return client.json('/candidate/case/workbook', { ...opts, schema: signedUrlSchema });
    },
    /** 409 si no inició, venció o ya entregó. */
    saveDraft(draft: AccountingCaseAnswersDraft | AuditCaseAnswersDraft): Promise<{
      savedAt: string;
    }> {
      return client.json('/candidate/case/draft', {
        ...opts,
        method: 'PUT',
        body: draft,
        schema: draftSavedResponseSchema,
      });
    },
    submit(answers: AccountingCaseAnswers | AuditCaseAnswers): Promise<CandidateCase> {
      return client.json('/candidate/case/submit', {
        ...opts,
        method: 'POST',
        body: answers,
        schema: candidateCaseSchema,
      });
    },
    /** multipart, campo `workbook`. 413 muy grande, 415 no es un .xlsx válido, 409 vencido. */
    uploadEvidence(file: File, onProgress: Progress = () => undefined): Promise<CaseEvidenceView> {
      const form = new FormData();
      form.append('workbook', file, file.name);
      if (typeof XMLHttpRequest === 'undefined') {
        return client.json(EVIDENCE_PATH, {
          ...opts,
          method: 'POST',
          body: form,
          schema: caseEvidenceViewSchema,
        });
      }
      return uploadWithProgress(form, onProgress);
    },
  };
}

export type CaseApi = ReturnType<typeof createCaseApi>;
export const caseApi = createCaseApi();

export type CaseErrorKind = DeliverableErrorKind | 'unsupported';

/** Como el entregable, más 415 (el Excel no es un .xlsx válido o trae macros). */
export function caseErrorKind(error: unknown): CaseErrorKind {
  if (isApiError(error) && error.status === 415) return 'unsupported';
  return deliverableErrorKind(error);
}
