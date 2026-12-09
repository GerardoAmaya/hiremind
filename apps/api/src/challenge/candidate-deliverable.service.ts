import { Injectable } from '@nestjs/common';
import {
  assertTransition,
  DELIVERABLE_MAX_BYTES,
  generatedHrCaseSchema,
  generatedProductCaseSchema,
  hrDeliverableDraftSchema,
  hrDeliverableSchema,
  productDeliverableDraftSchema,
  productDeliverableSchema,
  type CandidateDeliverable,
  type ChallengeTemplateKey,
  type CloseChallengeJob,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import type { CandidateClaims } from '../auth/token.service.js';
import { loadInterviewForSession } from '../candidate-portal/candidate-portal.service.js';
import { ApiError, conflict, notFound, unauthorized } from '../common/api-error.js';
import { parseOrBadRequest } from '../common/zod-validation.pipe.js';
import { DbService, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { GradingService } from '../grading/grading.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { candidateChallengeStatus } from './candidate-challenge-state.js';
import { candidateHrCase } from './case/role-cases.js';
import { candidateProductCase } from './product-case.js';

/** Cierre de un reto en la plataforma (mismo job `close_challenge` que CODE). */
export type DeliverableCloseJob = Extract<CloseChallengeJob, { deliverableId: string }>;

/** Retos que viven en la plataforma (fila Deliverable): entregables (F4.5) y CASE (F4.5b). */
export type PlatformChallengeType = 'DELIVERABLE' | 'CASE';

const CLOSE_CHALLENGE_JOB = 'close_challenge';
/** Tolerancia del reloj de la cola: un cierre que llega antes de esto se reprograma. */
const EARLY_CLOSE_TOLERANCE_MS = 5_000;

const invalidSession = () => unauthorized('Invalid or expired session');
const noChallenge = (type: PlatformChallengeType) =>
  notFound(
    type === 'CASE'
      ? 'No case challenge for this interview'
      : 'No deliverable challenge for this interview',
  );
const tooLarge = () => new ApiError(413, 'bad_request', 'The deliverable is too large');

const deliverableSelect = {
  id: true,
  roundId: true,
  interviewId: true,
  content: true,
  savedAt: true,
  startedAt: true,
  deadlineAt: true,
  submittedAt: true,
  autoSubmitted: true,
} as const;

/** Bloquea el entregable: guardado, entrega y cierre se serializan aquí. */
export async function lockDeliverable(tx: Tx, deliverableId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "Deliverable" WHERE "id" = ${deliverableId}::uuid FOR UPDATE`;
}

/** Tamaño del contenido tal como se guarda (el parser ya cortó el cuerpo en DELIVERABLE_MAX_BYTES). */
function assertSize(content: unknown): void {
  if (Buffer.byteLength(JSON.stringify(content), 'utf8') > DELIVERABLE_MAX_BYTES) throw tooLarge();
}

/** Esquemas del entregable según la plantilla (PRODUCT de F4.5, HR de F4.5b). */
function deliverableSchemas(template: ChallengeTemplateKey) {
  return template === 'HR'
    ? { draft: hrDeliverableDraftSchema, final: hrDeliverableSchema }
    : { draft: productDeliverableDraftSchema, final: productDeliverableSchema };
}

/** Vista del candidato. El caso solo se muestra con el reloj corriendo (como las HUs de F4). */
async function loadView(tx: Tx, interviewId: string): Promise<CandidateDeliverable | null> {
  const interview = await tx.interview.findUniqueOrThrow({
    where: { id: interviewId },
    select: {
      status: true,
      job: {
        select: {
          language: true,
          challengeMinutes: true,
          challenge: {
            select: { type: true, template: true, status: true, productCase: true, roleCase: true },
          },
        },
      },
    },
  });
  const challenge = interview.job.challenge;
  if (challenge?.type !== 'DELIVERABLE') return null;
  const [behavioral, deliverable] = await Promise.all([
    tx.round.findUnique({
      where: { interviewId_type: { interviewId, type: 'BEHAVIORAL' } },
      select: { status: true },
    }),
    tx.deliverable.findUnique({ where: { interviewId }, select: deliverableSelect }),
  ]);
  const status = candidateChallengeStatus({
    challengeStatus: challenge.status,
    behavioralStatus: behavioral?.status ?? null,
    interviewStatus: interview.status,
    repo: deliverable === null ? null : { ...deliverable, writeRevokedAt: null },
  });
  const running = status === 'IN_PROGRESS' || status === 'SUBMITTED';
  const hr = challenge.template === 'HR';
  const productCase = generatedProductCaseSchema.safeParse(challenge.productCase);
  const hrCase = generatedHrCaseSchema.safeParse(challenge.roleCase);
  const content = deliverable?.content ?? null;
  const productDraft = productDeliverableDraftSchema.safeParse(content);
  const hrDraft = hrDeliverableDraftSchema.safeParse(content);
  return {
    status,
    language: interview.job.language,
    durationMinutes: interview.job.challengeMinutes,
    template: hr ? 'HR' : 'PRODUCT',
    case: !hr && running && productCase.success ? candidateProductCase(productCase.data) : null,
    draft: !hr && productDraft.success ? productDraft.data : null,
    hrCase: hr && running && hrCase.success ? candidateHrCase(hrCase.data) : null,
    hrDraft: hr && hrDraft.success ? hrDraft.data : null,
    savedAt: deliverable?.savedAt?.toISOString() ?? null,
    startedAt: deliverable?.startedAt.toISOString() ?? null,
    deadlineAt: deliverable?.deadlineAt.toISOString() ?? null,
    submittedAt: deliverable?.submittedAt?.toISOString() ?? null,
  };
}

/**
 * Retos en la plataforma: entregables (PRODUCT, HR) y, a través de CandidateCaseService, los CASE
 * (ACCOUNTING, AUDIT). Inicio con reloj del servidor, autoguardado, entrega y cierre automático al
 * vencer. Toda hora la decide el servidor; la sesión del candidato solo alcanza su propia
 * entrevista (anti-BOLA): nunca se acepta un id del cliente.
 */
@Injectable()
export class CandidateDeliverableService {
  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly grading: GradingService,
  ) {}

  async view(claims: CandidateClaims): Promise<CandidateDeliverable> {
    await this.closeIfOverdue(claims);
    const view = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      return loadView(tx, interview.id);
    });
    if (view === null) throw noChallenge('DELIVERABLE');
    return view;
  }

  async start(claims: CandidateClaims): Promise<CandidateDeliverable> {
    await this.startFor(claims, 'DELIVERABLE');
    return this.view(claims);
  }

  /** Autoguardado: el borrador se valida con el esquema de la plantilla del reto. */
  saveDraft(claims: CandidateClaims, body: unknown): Promise<{ savedAt: string }> {
    return this.saveContent(claims, 'DELIVERABLE', (template) =>
      parseOrBadRequest(deliverableSchemas(template).draft, body),
    );
  }

  /** Entrega final, con los mínimos estrictos de la plantilla. */
  async submit(claims: CandidateClaims, body: unknown): Promise<CandidateDeliverable> {
    await this.submitContent(claims, 'DELIVERABLE', (template) =>
      parseOrBadRequest(deliverableSchemas(template).final, body),
    );
    return this.view(claims);
  }

  /** Red de seguridad: si el cierre programado se perdió, se entrega aquí mismo (solo base). */
  async closeIfOverdue(claims: CandidateClaims): Promise<void> {
    const overdue = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      return tx.deliverable.findUnique({
        where: { interviewId: interview.id },
        select: { id: true, deadlineAt: true, submittedAt: true },
      });
    });
    if (overdue !== null && overdue.submittedAt === null && overdue.deadlineAt <= new Date()) {
      await this.close({ organizationId: claims.orgId, deliverableId: overdue.id });
    }
  }

  /**
   * Inicio (idempotente): crea la ronda CHALLENGE y la fila Deliverable con deadlineAt = ahora +
   * Job.challengeMinutes, mueve la entrevista a CHALLENGE y programa el cierre al vencer.
   */
  async startFor(claims: CandidateClaims, type: PlatformChallengeType): Promise<void> {
    const scheduled = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interview.id },
        select: {
          status: true,
          job: {
            select: {
              challengeMinutes: true,
              evaluationMode: true,
              challenge: { select: { id: true, type: true, status: true } },
            },
          },
        },
      });
      const challenge = row.job.challenge;
      // Modo TECHNICAL_INTERVIEW: la vacante no tiene reto (aunque alguien haya generado uno).
      if (row.job.evaluationMode !== 'CHALLENGE') throw conflict('This job has no challenge');
      if (challenge?.type !== type) throw noChallenge(type);
      const existing = await tx.deliverable.findUnique({
        where: { interviewId: interview.id },
        select: { id: true },
      });
      if (existing !== null) return null;
      const behavioral = await tx.round.findUnique({
        where: { interviewId_type: { interviewId: interview.id, type: 'BEHAVIORAL' } },
        select: { status: true },
      });
      const status = candidateChallengeStatus({
        challengeStatus: challenge.status,
        behavioralStatus: behavioral?.status ?? null,
        interviewStatus: row.status,
        repo: null,
      });
      if (status !== 'READY') throw conflict('The challenge cannot be started yet');

      await tx.round.createMany({
        data: [{ organizationId: claims.orgId, interviewId: interview.id, type: 'CHALLENGE' }],
        skipDuplicates: true,
      });
      const round = await tx.round.findUniqueOrThrow({
        where: { interviewId_type: { interviewId: interview.id, type: 'CHALLENGE' } },
        select: { id: true },
      });
      const startedAt = new Date();
      const deadlineAt = new Date(startedAt.getTime() + row.job.challengeMinutes * 60_000);
      const created = await tx.deliverable.createMany({
        data: [
          {
            organizationId: claims.orgId,
            interviewId: interview.id,
            roundId: round.id,
            challengeId: challenge.id,
            startedAt,
            deadlineAt,
          },
        ],
        skipDuplicates: true,
      });
      // Otro inicio concurrente ganó: su reloj es el que vale.
      if (created.count !== 1) return null;
      const deliverable = await tx.deliverable.findUniqueOrThrow({
        where: { interviewId: interview.id },
        select: { id: true },
      });
      await tx.round.updateMany({
        where: { id: round.id, status: 'PENDING' },
        data: { status: 'IN_PROGRESS', startedAt },
      });
      assertTransition('BEHAVIORAL', 'CHALLENGE');
      const moved = await tx.interview.updateMany({
        where: {
          id: interview.id,
          status: 'BEHAVIORAL',
          // Una vacante en modo TECHNICAL_INTERVIEW nunca tiene reto.
          job: { evaluationMode: 'CHALLENGE' },
        },
        data: { status: 'CHALLENGE' },
      });
      if (moved.count !== 1) {
        throw conflict('The interview is not in a state that allows this action');
      }
      await audit(tx, {
        organizationId: claims.orgId,
        actorId: null,
        action: 'challenge.started',
        targetType: 'Interview',
        targetId: interview.id,
        before: { status: 'BEHAVIORAL' },
        after: { status: 'CHALLENGE', deadlineAt: deadlineAt.toISOString() },
      });
      return { deliverableId: deliverable.id, deadlineAt };
    });
    if (scheduled !== null) {
      await this.enqueueClose(claims.orgId, scheduled.deliverableId, scheduled.deadlineAt);
    }
  }

  /**
   * Autoguardado. `parse` valida el cuerpo con el esquema de la plantilla (400 si no cuadra).
   * 409 si no inició, ya venció (hora del servidor) o ya se entregó.
   */
  async saveContent(
    claims: CandidateClaims,
    type: PlatformChallengeType,
    parse: (template: ChallengeTemplateKey) => unknown,
  ): Promise<{ savedAt: string }> {
    return this.db.asOrg(claims.orgId, async (tx) => {
      const own = await this.ownDeliverable(tx, claims, type);
      const content = parse(own.template);
      assertSize(content);
      await lockDeliverable(tx, own.id);
      const now = new Date();
      const saved = await tx.deliverable.updateMany({
        where: { id: own.id, submittedAt: null, deadlineAt: { gt: now } },
        data: { content: content as Prisma.InputJsonValue, savedAt: now },
      });
      if (saved.count !== 1) throw conflict('The deliverable can no longer be edited');
      return { savedAt: now.toISOString() };
    });
  }

  /** Entrega final (validada por `parse`). 409 después del plazo o si ya se entregó. */
  async submitContent(
    claims: CandidateClaims,
    type: PlatformChallengeType,
    parse: (template: ChallengeTemplateKey) => unknown,
  ): Promise<void> {
    const interviewId = await this.db.asOrg(claims.orgId, async (tx) => {
      const own = await this.ownDeliverable(tx, claims, type);
      const content = parse(own.template);
      assertSize(content);
      await lockDeliverable(tx, own.id);
      const now = new Date();
      const submitted = await tx.deliverable.updateMany({
        where: { id: own.id, submittedAt: null, deadlineAt: { gt: now } },
        data: {
          content: content as Prisma.InputJsonValue,
          savedAt: now,
          submittedAt: now,
          autoSubmitted: false,
        },
      });
      if (submitted.count !== 1) throw conflict('The deliverable can no longer be submitted');
      return this.finalize(tx, claims.orgId, own.id);
    });
    await this.grading.ensureStarted(claims.orgId, interviewId);
  }

  /**
   * Cierre al vencer (tarea `close_challenge`, o la red de seguridad de `view`). Idempotente:
   * entrega el último borrador guardado tal cual (autoSubmitted, sin validación estricta).
   */
  async close(job: DeliverableCloseJob): Promise<void> {
    const seen: { interviewId: string | null } = { interviewId: null };
    const reschedule = await this.db.asOrg(job.organizationId, async (tx) => {
      const exists = await tx.deliverable.findUnique({
        where: { id: job.deliverableId },
        select: { id: true, interviewId: true },
      });
      if (exists === null) return null;
      seen.interviewId = exists.interviewId;
      await lockDeliverable(tx, job.deliverableId);
      const deliverable = await tx.deliverable.findUniqueOrThrow({
        where: { id: job.deliverableId },
        select: deliverableSelect,
      });
      if (deliverable.submittedAt !== null) {
        // Entregado por el candidato: solo asegura que la ronda y la entrevista avanzaron.
        await this.finalize(tx, job.organizationId, deliverable.id);
        return null;
      }
      const now = new Date();
      // Llegó antes de hora (reloj de la cola): se reprograma al plazo.
      if (deliverable.deadlineAt.getTime() - now.getTime() > EARLY_CLOSE_TOLERANCE_MS) {
        return deliverable.deadlineAt;
      }
      await tx.deliverable.update({
        where: { id: deliverable.id },
        data: {
          submittedAt: now < deliverable.startedAt ? deliverable.startedAt : now,
          autoSubmitted: true,
        },
      });
      await this.finalize(tx, job.organizationId, deliverable.id);
      return null;
    });
    if (reschedule !== null) {
      await this.enqueueClose(job.organizationId, job.deliverableId, reschedule);
    } else if (seen.interviewId !== null) {
      // F5: con la entrevista en GRADING, la calificación arranca (idempotente).
      await this.grading.ensureStarted(job.organizationId, seen.interviewId);
    }
  }

  /**
   * Fila Deliverable de la entrevista de la sesión (nunca por un id del cliente), con la plantilla
   * de su reto. 404 si el reto de la vacante es de otro tipo; 409 si no inició.
   */
  async ownDeliverable(
    tx: Tx,
    claims: CandidateClaims,
    type: PlatformChallengeType,
  ): Promise<{ id: string; template: ChallengeTemplateKey; challengeId: string }> {
    const interview = await loadInterviewForSession(tx, claims);
    if (interview === null) throw invalidSession();
    const row = await tx.interview.findUniqueOrThrow({
      where: { id: interview.id },
      select: { job: { select: { challenge: { select: { type: true, template: true } } } } },
    });
    if (row.job.challenge?.type !== type) throw noChallenge(type);
    const deliverable = await tx.deliverable.findUnique({
      where: { interviewId: interview.id },
      select: { id: true, challengeId: true },
    });
    if (deliverable === null) throw conflict('The challenge has not started');
    return {
      id: deliverable.id,
      template: row.job.challenge.template,
      challengeId: deliverable.challengeId,
    };
  }

  /** Ronda COMPLETED y entrevista CHALLENGE -> GRADING (una sola vez). */
  private async finalize(tx: Tx, organizationId: string, deliverableId: string): Promise<string> {
    const deliverable = await tx.deliverable.findUniqueOrThrow({
      where: { id: deliverableId },
      select: deliverableSelect,
    });
    const now = new Date();
    const round = await tx.round.updateMany({
      where: { id: deliverable.roundId, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      data: { status: 'COMPLETED', endedAt: now },
    });
    if (round.count === 0) return deliverable.interviewId;
    const interview = await tx.interview.findUniqueOrThrow({
      where: { id: deliverable.interviewId },
      select: { status: true },
    });
    if (interview.status === 'CHALLENGE') {
      assertTransition('CHALLENGE', 'GRADING');
      await tx.interview.updateMany({
        where: { id: deliverable.interviewId, status: 'CHALLENGE' },
        data: { status: 'GRADING' },
      });
    }
    await audit(tx, {
      organizationId,
      actorId: null,
      action: 'challenge.submitted',
      targetType: 'Interview',
      targetId: deliverable.interviewId,
      before: { status: interview.status },
      after: {
        status: interview.status === 'CHALLENGE' ? 'GRADING' : interview.status,
        autoSubmitted: deliverable.autoSubmitted,
        hasContent: deliverable.content !== null,
      },
    });
    await notifyInterview(tx, {
      organizationId,
      interviewId: deliverable.interviewId,
      type: 'CHALLENGE_SUBMITTED',
    });
    return deliverable.interviewId;
  }

  /** Programa (o pide ya) el cierre. Deduplicado por entregable y hora. */
  private enqueueClose(organizationId: string, deliverableId: string, runAt: Date): Promise<void> {
    return this.queue.enqueue(
      CLOSE_CHALLENGE_JOB,
      { organizationId, deliverableId } satisfies DeliverableCloseJob,
      { runAt, dedupeKey: `close-d-${deliverableId}-${String(runAt.getTime())}` },
    );
  }
}
