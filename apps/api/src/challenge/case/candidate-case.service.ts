import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  accountingCaseAnswersDraftSchema,
  accountingCaseAnswersSchema,
  auditCaseAnswersDraftSchema,
  auditCaseAnswersSchema,
  generatedAccountingCaseSchema,
  generatedAuditCaseSchema,
  SIGNED_URL_TTL_SECONDS,
  type CandidateCase,
  type CaseEvidenceView,
  type ChallengeTemplateKey,
  type SignedUrl,
} from '@hiremind/shared';
import { audit } from '../../audit/audit.js';
import type { CandidateClaims } from '../../auth/token.service.js';
import { loadInterviewForSession } from '../../candidate-portal/candidate-portal.service.js';
import { conflict, notFound, unauthorized } from '../../common/api-error.js';
import { parseOrBadRequest } from '../../common/zod-validation.pipe.js';
import { DbService, type Tx } from '../../db/db.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { candidateChallengeStatus } from '../candidate-challenge-state.js';
import { CandidateDeliverableService, lockDeliverable } from '../candidate-deliverable.service.js';
import { XLSX_CONTENT_TYPE } from './case-workbook.js';
import { candidateAccountingCase, candidateAuditCase } from './role-cases.js';
import { readCasePrefill } from './case-answer-sheets.js';
import { inspectEvidence } from './xlsx-evidence.js';

const invalidSession = () => unauthorized('Invalid or expired session');
const noCase = () => notFound('No case challenge for this interview');

const UUID = /^[0-9a-f-]{36}$/i;

/** Llave aleatoria de la evidencia: la arma el servidor, nada sale del nombre del archivo. */
export function caseEvidenceKey(orgId: string, deliverableId: string): string {
  if (!UUID.test(orgId) || !UUID.test(deliverableId))
    throw new Error('Invalid ids for evidence key');
  return `orgs/${orgId}/cases/${deliverableId}/evidence-${randomUUID()}.xlsx`;
}

/** Esquemas de las respuestas según la plantilla CASE. */
function answerSchemas(template: ChallengeTemplateKey) {
  if (template === 'AUDIT')
    return { draft: auditCaseAnswersDraftSchema, final: auditCaseAnswersSchema };
  if (template === 'ACCOUNTING') {
    return { draft: accountingCaseAnswersDraftSchema, final: accountingCaseAnswersSchema };
  }
  throw noCase();
}

async function loadView(tx: Tx, interviewId: string): Promise<CandidateCase | null> {
  const interview = await tx.interview.findUniqueOrThrow({
    where: { id: interviewId },
    select: {
      status: true,
      job: {
        select: {
          language: true,
          challengeMinutes: true,
          evaluationMode: true,
          challenge: {
            select: { type: true, template: true, status: true, roleCase: true, workbookKey: true },
          },
        },
      },
    },
  });
  const challenge = interview.job.challenge;
  // Modo TECHNICAL_INTERVIEW: la vacante no tiene caso aunque quede uno generado antes del cambio.
  if (interview.job.evaluationMode !== 'CHALLENGE') return null;
  if (challenge?.type !== 'CASE') return null;
  const [behavioral, row] = await Promise.all([
    tx.round.findUnique({
      where: { interviewId_type: { interviewId, type: 'BEHAVIORAL' } },
      select: { status: true },
    }),
    tx.deliverable.findUnique({
      where: { interviewId },
      select: {
        content: true,
        savedAt: true,
        startedAt: true,
        deadlineAt: true,
        submittedAt: true,
        evidenceSizeBytes: true,
        evidenceUploadedAt: true,
      },
    }),
  ]);
  const status = candidateChallengeStatus({
    challengeStatus: challenge.status,
    behavioralStatus: behavioral?.status ?? null,
    interviewStatus: interview.status,
    repo: row === null ? null : { ...row, writeRevokedAt: null },
  });
  const running = status === 'IN_PROGRESS' || status === 'SUBMITTED';
  const audit = challenge.template === 'AUDIT';
  const accountingCase = generatedAccountingCaseSchema.safeParse(challenge.roleCase);
  const auditCase = generatedAuditCaseSchema.safeParse(challenge.roleCase);
  const content = row?.content ?? null;
  const accountingDraft = accountingCaseAnswersDraftSchema.safeParse(content);
  const auditDraft = auditCaseAnswersDraftSchema.safeParse(content);
  const evidence: CaseEvidenceView | null =
    row?.evidenceUploadedAt != null && row.evidenceSizeBytes != null
      ? { uploadedAt: row.evidenceUploadedAt.toISOString(), sizeBytes: row.evidenceSizeBytes }
      : null;
  return {
    status,
    language: interview.job.language,
    durationMinutes: interview.job.challengeMinutes,
    template: audit ? 'AUDIT' : 'ACCOUNTING',
    accounting:
      !audit && running && accountingCase.success
        ? candidateAccountingCase(accountingCase.data)
        : null,
    audit: audit && running && auditCase.success ? candidateAuditCase(auditCase.data) : null,
    accountingDraft: !audit && accountingDraft.success ? accountingDraft.data : null,
    auditDraft: audit && auditDraft.success ? auditDraft.data : null,
    workbookAvailable: running && challenge.workbookKey !== null,
    evidence,
    savedAt: row?.savedAt?.toISOString() ?? null,
    startedAt: row?.startedAt.toISOString() ?? null,
    deadlineAt: row?.deadlineAt.toISOString() ?? null,
    submittedAt: row?.submittedAt?.toISOString() ?? null,
  };
}

/**
 * Reto CASE del candidato (F4.5b, ACCOUNTING y AUDIT): el ciclo de vida (inicio, reloj del
 * servidor, autoguardado, entrega, cierre al vencer) es el del entregable; aquí se suman la
 * descarga del Excel con URL firmada y la evidencia (su Excel de trabajo). Todo por la sesión del
 * candidato: nunca un id del cliente (anti-BOLA).
 */
@Injectable()
export class CandidateCaseService {
  constructor(
    private readonly db: DbService,
    private readonly lifecycle: CandidateDeliverableService,
    private readonly storage: StorageService,
  ) {}

  async view(claims: CandidateClaims): Promise<CandidateCase> {
    await this.lifecycle.closeIfOverdue(claims);
    const view = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      return loadView(tx, interview.id);
    });
    if (view === null) throw noCase();
    return view;
  }

  async start(claims: CandidateClaims): Promise<CandidateCase> {
    await this.lifecycle.startFor(claims, 'CASE');
    return this.view(claims);
  }

  /** URL firmada corta del Excel del caso; solo después de iniciar. */
  async workbookUrl(claims: CandidateClaims): Promise<SignedUrl> {
    const key = await this.db.asOrg(claims.orgId, async (tx) => {
      const own = await this.lifecycle.ownDeliverable(tx, claims, 'CASE');
      const challenge = await tx.challenge.findUniqueOrThrow({
        where: { id: own.challengeId },
        select: { workbookKey: true },
      });
      return challenge.workbookKey;
    });
    if (key === null) throw notFound('The case workbook is not available');
    const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000);
    const url = await this.storage.signedGetUrl(key, SIGNED_URL_TTL_SECONDS);
    return { url, expiresAt: expiresAt.toISOString() };
  }

  saveDraft(claims: CandidateClaims, body: unknown): Promise<{ savedAt: string }> {
    return this.lifecycle.saveContent(claims, 'CASE', (template) =>
      parseOrBadRequest(answerSchemas(template).draft, body),
    );
  }

  async submit(claims: CandidateClaims, body: unknown): Promise<CandidateCase> {
    await this.lifecycle.submitContent(claims, 'CASE', (template) =>
      parseOrBadRequest(answerSchemas(template).final, body),
    );
    return this.view(claims);
  }

  /**
   * Evidencia: el Excel de trabajo del candidato. Se valida (tipo, tamaño, zip seguro, sin macros)
   * y se leen sus señales ANTES de tocar la base; se guarda en R2 con llave del servidor y se
   * reemplaza la anterior. 409 si no inició, venció o ya entregó.
   */
  async uploadEvidence(
    claims: CandidateClaims,
    file: { buffer: Buffer; originalname: string },
  ): Promise<CaseEvidenceView> {
    const signals = inspectEvidence(file.buffer, file.originalname);
    const own = await this.db.asOrg(claims.orgId, async (tx) => {
      const row = await this.lifecycle.ownDeliverable(tx, claims, 'CASE');
      const state = await tx.deliverable.findUniqueOrThrow({
        where: { id: row.id },
        select: { submittedAt: true, deadlineAt: true },
      });
      if (state.submittedAt !== null || state.deadlineAt <= new Date()) {
        throw conflict('The case can no longer be edited');
      }
      return row;
    });
    const key = caseEvidenceKey(claims.orgId, own.id);
    await this.storage.put({
      key,
      body: file.buffer,
      contentType: XLSX_CONTENT_TYPE,
      contentDisposition: 'attachment; filename="evidence.xlsx"',
    });
    const result = await this.db.asOrg(claims.orgId, async (tx) => {
      await lockDeliverable(tx, own.id);
      const previous = await tx.deliverable.findUniqueOrThrow({
        where: { id: own.id },
        select: { evidenceKey: true },
      });
      const now = new Date();
      // La hora válida es la del servidor al terminar de recibir el archivo.
      const saved = await tx.deliverable.updateMany({
        where: { id: own.id, submittedAt: null, deadlineAt: { gt: now } },
        data: {
          evidenceKey: key,
          evidenceSignals: signals,
          evidenceSizeBytes: file.buffer.byteLength,
          evidenceUploadedAt: now,
        },
      });
      if (saved.count !== 1) return { ok: false as const, previous: null };
      await audit(tx, {
        organizationId: claims.orgId,
        actorId: null,
        action: 'case.evidence_uploaded',
        targetType: 'Deliverable',
        targetId: own.id,
        after: { sizeBytes: file.buffer.byteLength, ...signals },
      });
      return { ok: true as const, previous: previous.evidenceKey, uploadedAt: now };
    });
    if (!result.ok) {
      await this.storage.delete(key).catch(() => undefined);
      throw conflict('The case can no longer be edited');
    }
    if (result.previous !== null) await this.storage.delete(result.previous).catch(() => undefined);
    // Ayuda opcional: si llenó las hojas de respuestas, se devuelven para rellenar el formulario.
    // No se guarda ni se califica: el candidato lo revisa y entrega desde la página.
    const prefill = await readCasePrefill(file.buffer);
    return {
      uploadedAt: result.uploadedAt.toISOString(),
      sizeBytes: file.buffer.byteLength,
      ...(prefill === null ? {} : { prefill }),
    };
  }
}
