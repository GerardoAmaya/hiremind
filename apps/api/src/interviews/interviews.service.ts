import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  assertTransition,
  decisionAllowed,
  isTerminalStatus,
  laneStatuses,
  MAGIC_LINK_TTL_SECONDS,
  type ApiEnv,
  type HiringDecision,
  type Interview,
  type InterviewDecision,
  type InterviewDetail,
  type InterviewInput,
  type InterviewListQuery,
  type InterviewStatus,
  type InterviewSummary,
  type Locale,
  type Page,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import {
  ApiError,
  candidateArchived,
  conflict,
  decisionNotAllowed,
  notFound,
} from '../common/api-error.js';
import { normalizeEmail } from '../common/normalize-email.js';
import { keysetAfter, keysetOrder, keysetTake, toPage } from '../common/pagination.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';
import type { EmailMessage } from '../email/email.service.js';
import { candidateInvitationEmail, candidateRejectionEmail } from '../email/templates.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';

const interviewNotFound = () => notFound('Interview not found');

/** Mensaje del 409 decision_not_allowed (en inglés, sin datos del candidato). */
function decisionRuleMessage(from: HiringDecision, to: HiringDecision): string {
  if (from === 'HIRED' || from === 'REJECTED') {
    return 'Undo the current decision before setting another one';
  }
  if (to === 'HIRED') return 'A candidate can be hired only after the evaluation is completed';
  return 'The interview has not started, or it was cancelled or expired; it cannot advance';
}

const interviewInclude = {
  job: { select: { title: true } },
  candidate: { select: { name: true } },
} as const;

interface InterviewRow {
  id: string;
  jobId: string;
  candidateId: string;
  status: Interview['status'];
  linkExpiresAt: Date;
  consentedAt: Date | null;
  decision: Interview['decision'];
  decisionReason: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  job: { title: string };
  candidate: { name: string };
}

function toInterview(row: InterviewRow): Interview {
  return {
    id: row.id,
    jobId: row.jobId,
    candidateId: row.candidateId,
    jobTitle: row.job.title,
    candidateName: row.candidate.name,
    status: row.status,
    linkExpiresAt: row.linkExpiresAt.toISOString(),
    consentedAt: row.consentedAt?.toISOString() ?? null,
    decision: row.decision,
    decisionReason: row.decisionReason,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Magic link nuevo: 32 bytes aleatorios; en la base solo queda su SHA-256. */
function newMagicLink(): { token: string; hash: string; expiresAt: Date } {
  const token = generateOpaqueToken();
  return {
    token,
    hash: hashToken(token),
    expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_SECONDS * 1000),
  };
}

/** Datos para el correo de invitación (se leen dentro de la transacción, se envían después). */
interface InvitationMail {
  to: string;
  language: Locale;
  candidateName: string;
  organizationName: string;
  jobTitle: string;
}

async function loadInvitationMail(tx: Tx, interviewId: string): Promise<InvitationMail> {
  const row = await tx.interview.findUniqueOrThrow({
    where: { id: interviewId },
    select: {
      job: { select: { title: true, language: true } },
      candidate: { select: { name: true, email: true } },
      organization: { select: { name: true } },
    },
  });
  return {
    to: row.candidate.email,
    language: row.job.language,
    candidateName: row.candidate.name,
    organizationName: row.organization.name,
    jobTitle: row.job.title,
  };
}

export interface IssuedInterview {
  interview: Interview;
  /** Link en claro: solo existe en memoria para enviarlo por correo (y en dev, en la respuesta). */
  magicLink: string;
  /** F8: empresa demo (el correo no sale; el link vuelve en la respuesta). */
  demo: boolean;
}

@Injectable()
export class InterviewsService {
  private readonly logger = new Logger('Interviews');

  constructor(
    private readonly db: DbService,
    private readonly email: EmailService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly policy: OrgPolicyService,
  ) {}

  magicLinkUrl(token: string): string {
    return `${this.env.WEB_BASE_URL}/i/${token}`;
  }

  /** Página de entrevistas (las más nuevas primero) con filtros combinables del tablero. */
  async list(query: InterviewListQuery): Promise<Page<Interview>> {
    const rows = await this.db.tenant((tx) =>
      tx.interview.findMany({
        where: {
          AND: [
            query.lane === undefined ? {} : { status: { in: [...laneStatuses(query.lane)] } },
            query.decision === undefined ? {} : { decision: query.decision },
            query.candidateId === undefined ? {} : { candidateId: query.candidateId },
            query.jobId === undefined ? {} : { jobId: query.jobId },
            keysetAfter(query.cursor, 'createdAt'),
          ],
        },
        include: interviewInclude,
        orderBy: keysetOrder('createdAt'),
        take: keysetTake(query),
      }),
    );
    return toPage(rows, query, (r) => r.createdAt, toInterview);
  }

  /** Conteos por estado y decisión (agrupado en la base, a lo más 11 x 4 filas). */
  async summary(): Promise<InterviewSummary> {
    const groups = await this.db.tenant((tx) =>
      tx.interview.groupBy({
        by: ['status', 'decision'],
        _count: { _all: true },
        orderBy: [{ status: 'asc' }, { decision: 'asc' }],
      }),
    );
    return {
      counts: groups.map((g) => ({ status: g.status, decision: g.decision, count: g._count._all })),
    };
  }

  /**
   * Detalle de una entrevista. La extensión y RLS filtran por la empresa del contexto: el id de
   * otra empresa no existe (404, anti-BOLA). Consultas en serie dentro de la transacción.
   */
  async get(interviewId: string): Promise<InterviewDetail> {
    return this.db.tenant(async (tx) => {
      const row = await tx.interview.findUnique({
        where: { id: interviewId },
        select: {
          id: true,
          jobId: true,
          candidateId: true,
          status: true,
          linkExpiresAt: true,
          consentedAt: true,
          decision: true,
          decisionReason: true,
          decidedAt: true,
          createdAt: true,
          updatedAt: true,
          job: {
            select: {
              title: true,
              level: true,
              language: true,
              status: true,
              evaluationMode: true,
            },
          },
          candidate: { select: { name: true, email: true, profileStatus: true } },
        },
      });
      if (row === null) throw interviewNotFound();
      const rounds = await tx.round.findMany({
        where: { interviewId },
        orderBy: { createdAt: 'asc' },
        select: {
          type: true,
          status: true,
          startedAt: true,
          endedAt: true,
          durationMs: true,
          score: true,
        },
      });
      return {
        ...toInterview(row),
        updatedAt: row.updatedAt.toISOString(),
        candidate: {
          id: row.candidateId,
          name: row.candidate.name,
          email: row.candidate.email,
          profileStatus: row.candidate.profileStatus,
        },
        job: {
          id: row.jobId,
          title: row.job.title,
          level: row.job.level,
          language: row.job.language,
          status: row.job.status,
          evaluationMode: row.job.evaluationMode,
        },
        rounds: rounds.map((r) => ({
          type: r.type,
          status: r.status,
          startedAt: r.startedAt?.toISOString() ?? null,
          endedAt: r.endedAt?.toISOString() ?? null,
          durationMs: r.durationMs,
          score: r.score,
        })),
      };
    });
  }

  /** Crea la entrevista (vacante OPEN y candidato de la misma empresa) y envía el magic link. */
  async create(auth: AuthContext, input: InterviewInput): Promise<IssuedInterview> {
    const link = newMagicLink();
    const created = await this.db
      .tenant(async (tx) => {
        // F8: cuota de entrevistas por día de la empresa (dentro de la transacción).
        await this.policy.assertInterviewQuota(tx, auth.orgId);
        return this.createInTx(tx, auth, input, link);
      })
      .catch(async (error: unknown) => {
        if (error instanceof ApiError && error.code === 'interview_quota_exceeded') {
          await this.policy.recordInterviewQuotaHit(auth.orgId);
        }
        throw error;
      });
    const { interview, mail } = created;
    const magicLink = this.magicLinkUrl(link.token);
    const demo = await this.policy.isDemo(auth.orgId);
    await this.sendInvitation(mail, magicLink, link.expiresAt, demo);
    return { interview, magicLink, demo };
  }

  private async createInTx(
    tx: Tx,
    auth: AuthContext,
    input: InterviewInput,
    link: ReturnType<typeof newMagicLink>,
  ): Promise<{ interview: Interview; mail: InvitationMail }> {
    // La extensión filtra por empresa: una vacante o candidato de otra empresa no existe (404).
    const job = await tx.job.findUnique({
      where: { id: input.jobId },
      select: { status: true },
    });
    if (job === null) throw notFound('Job not found');
    if (job.status !== 'OPEN') throw conflict('The job is not open');
    const candidate = await tx.candidate.findUnique({
      where: { id: input.candidateId },
      select: { id: true, archivedAt: true },
    });
    if (candidate === null) throw notFound('Candidate not found');
    // Archivado: no admite entrevistas nuevas hasta restaurarlo (409 con código propio).
    if (candidate.archivedAt !== null) throw candidateArchived();

    const active = await tx.interview.findFirst({
      where: {
        jobId: input.jobId,
        candidateId: input.candidateId,
        status: { notIn: ['COMPLETED', 'EXPIRED', 'CANCELLED'] },
      },
      select: { id: true },
    });
    if (active !== null) {
      throw conflict('This candidate already has an active interview for this job');
    }

    const created = await tx.interview.create({
      data: {
        organizationId: auth.orgId,
        jobId: input.jobId,
        candidateId: input.candidateId,
        status: 'INVITED',
        magicLinkHash: link.hash,
        linkExpiresAt: link.expiresAt,
        createdById: auth.userId,
      },
      include: interviewInclude,
    });
    await audit(tx, {
      organizationId: auth.orgId,
      actorId: auth.userId,
      action: 'interview.created',
      targetType: 'Interview',
      targetId: created.id,
      after: { status: created.status, jobId: input.jobId, candidateId: input.candidateId },
    });
    return { interview: toInterview(created), mail: await loadInvitationMail(tx, created.id) };
  }

  /** Cancela desde cualquier estado no terminal (máquina de estados). */
  async cancel(auth: AuthContext, interviewId: string): Promise<Interview> {
    return this.db.tenant(async (tx) => {
      const current = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { status: true },
      });
      if (current === null) throw interviewNotFound();
      await this.cancelInTx(tx, auth, interviewId, current.status);
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interviewId },
        include: interviewInclude,
      });
      return toInterview(row);
    });
  }

  /**
   * Paso a CANCELLED (lo comparten "cancelar" y "descartar"). Al salir de un estado no terminal el
   * portal del candidato rechaza el magic link.
   */
  private async cancelInTx(
    tx: Tx,
    auth: AuthContext,
    interviewId: string,
    from: InterviewStatus,
  ): Promise<void> {
    assertTransition(from, 'CANCELLED');
    // Condicionado al estado leído: una transición concurrente no se pisa.
    const updated = await tx.interview.updateMany({
      where: { id: interviewId, status: from },
      data: { status: 'CANCELLED' },
    });
    if (updated.count !== 1) throw conflict('The interview changed, try again');
    await audit(tx, {
      organizationId: auth.orgId,
      actorId: auth.userId,
      action: 'interview.cancelled',
      targetType: 'Interview',
      targetId: interviewId,
      before: { status: from },
      after: { status: 'CANCELLED' },
    });
  }

  /**
   * Decisión de contratación. REJECTED ("descartar") cancela la entrevista si sigue en curso;
   * PENDING ("deshacer") limpia la decisión pero no reabre una entrevista ya cerrada. Las
   * transiciones siguen decisionAllowed (409 decision_not_allowed): desde HIRED o REJECTED solo se
   * deshace; avanzar exige un proceso empezado y vivo; contratar, la evaluación terminada. Si el
   * cliente manda `expectedDecision` y ya no coincide (otro reclutador decidió antes), 409. El motivo
   * es una nota interna: no va a la auditoría (solo si existe) ni al correo del candidato.
   */
  async decide(
    auth: AuthContext,
    interviewId: string,
    input: InterviewDecision,
  ): Promise<Interview> {
    const { interview, mail } = await this.db.tenant(async (tx) => {
      const current = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { status: true, decision: true },
      });
      if (current === null) throw interviewNotFound();
      // Pestaña vieja: decidir sobre una decisión distinta de la que se veía no es seguro.
      if (input.expectedDecision !== undefined && input.expectedDecision !== current.decision) {
        throw conflict('The interview changed, try again');
      }
      if (current.decision === input.decision) {
        throw conflict('The interview already has this decision');
      }
      // Reglas compartidas con la web (packages/shared decisionAllowed).
      if (!decisionAllowed(current.decision, input.decision, current.status)) {
        throw decisionNotAllowed(decisionRuleMessage(current.decision, input.decision));
      }
      const cancels = input.decision === 'REJECTED' && !isTerminalStatus(current.status);
      if (cancels) await this.cancelInTx(tx, auth, interviewId, current.status);

      const pending = input.decision === 'PENDING';
      const reason = input.reason === undefined || input.reason === '' ? null : input.reason;
      // Condicionado a la decisión (y al estado, si no se canceló aquí) leídos: dos reclutadores a
      // la vez no se pisan y una regla de estado no se salta por una carrera.
      const updated = await tx.interview.updateMany({
        where: {
          id: interviewId,
          decision: current.decision,
          ...(cancels ? {} : { status: current.status }),
        },
        data: {
          decision: input.decision,
          decisionReason: pending ? null : reason,
          decidedAt: pending ? null : new Date(),
          decidedById: pending ? null : auth.userId,
        },
      });
      if (updated.count !== 1) throw conflict('The interview changed, try again');
      const notify = input.decision === 'REJECTED' && input.notifyCandidate;
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: pending ? 'interview.decision_undone' : 'interview.decision_set',
        targetType: 'Interview',
        targetId: interviewId,
        before: { decision: current.decision, status: current.status },
        after: {
          decision: input.decision,
          status: cancels ? 'CANCELLED' : current.status,
          hasReason: !pending && reason !== null,
          candidateNotified: notify,
        },
      });
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interviewId },
        include: interviewInclude,
      });
      return {
        interview: toInterview(row),
        mail: notify ? await loadInvitationMail(tx, interviewId) : null,
      };
    });

    if (mail !== null) {
      const { to, language, candidateName, organizationName, jobTitle } = mail;
      await this.sendCandidateEmail(
        candidateRejectionEmail({ to, language, candidateName, organizationName, jobTitle }),
        await this.policy.isDemo(auth.orgId),
      );
    }
    return interview;
  }

  /** Nuevo magic link (el anterior deja de funcionar al cambiar el hash) y nuevo correo. */
  async resend(auth: AuthContext, interviewId: string): Promise<IssuedInterview> {
    const link = newMagicLink();
    const { interview, mail } = await this.db.tenant((tx) =>
      this.rotateLink(tx, { organizationId: auth.orgId, actorId: auth.userId }, interviewId, link),
    );
    const magicLink = this.magicLinkUrl(link.token);
    const demo = await this.policy.isDemo(auth.orgId);
    await this.sendInvitation(mail, magicLink, link.expiresAt, demo);
    return { interview, magicLink, demo };
  }

  /**
   * Reenvío pedido por el propio candidato desde su cuenta ("Mis aplicaciones"): mismo link nuevo
   * y mismo correo que el reenvío del reclutador, pero SOLO al correo del candidato de esa
   * entrevista, que debe coincidir con el correo verificado de la cuenta (si no, 404).
   */
  async resendForCandidate(
    organizationId: string,
    interviewId: string,
    verifiedEmail: string,
  ): Promise<void> {
    const link = newMagicLink();
    const { mail } = await this.db.asOrg(organizationId, async (tx) => {
      const owner = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { candidate: { select: { email: true } } },
      });
      // Correo normalizado en ambos lados (aplicaciones de invitado vinculadas pueden traer
      // mayúsculas o espacios guardados por otra vía).
      if (
        owner === null ||
        normalizeEmail(owner.candidate.email) !== normalizeEmail(verifiedEmail)
      ) {
        throw interviewNotFound();
      }
      return this.rotateLink(tx, { organizationId, actorId: null }, interviewId, link, {
        via: 'candidate_account',
      });
    });
    const demo = await this.policy.isDemo(organizationId);
    await this.sendInvitation(mail, this.magicLinkUrl(link.token), link.expiresAt, demo);
  }

  private async rotateLink(
    tx: Tx,
    actor: { organizationId: string; actorId: string | null },
    interviewId: string,
    link: ReturnType<typeof newMagicLink>,
    extra: Record<string, string> = {},
  ): Promise<{ interview: Interview; mail: InvitationMail }> {
    const current = await tx.interview.findUnique({
      where: { id: interviewId },
      select: { status: true },
    });
    if (current === null) throw interviewNotFound();
    if (isTerminalStatus(current.status)) throw conflict('The interview is closed');
    const updated = await tx.interview.updateMany({
      where: { id: interviewId, status: current.status },
      data: { magicLinkHash: link.hash, linkExpiresAt: link.expiresAt },
    });
    if (updated.count !== 1) throw conflict('The interview changed, try again');
    await audit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.actorId,
      action: 'interview.link_resent',
      targetType: 'Interview',
      targetId: interviewId,
      after: { linkExpiresAt: link.expiresAt.toISOString(), ...extra },
    });
    const row = await tx.interview.findUniqueOrThrow({
      where: { id: interviewId },
      include: interviewInclude,
    });
    return { interview: toInterview(row), mail: await loadInvitationMail(tx, interviewId) };
  }

  /**
   * El correo sale después de confirmar la transacción. Si el SMTP falla, la entrevista queda
   * creada y el reclutador puede reenviar el link; en el log no va ni el email ni el link.
   */
  private async sendInvitation(
    mail: InvitationMail,
    link: string,
    expiresAt: Date,
    demo: boolean,
  ): Promise<void> {
    // F8: en una demo nunca sale correo (solo queda una línea fija en el log, sin datos).
    await this.sendCandidateEmail(candidateInvitationEmail({ ...mail, link, expiresAt }), demo);
  }

  /** Envío tolerante a fallos: en una demo no sale nada; en el log no va ni el email ni el link. */
  private async sendCandidateEmail(message: EmailMessage, demo: boolean): Promise<void> {
    if (demo) {
      this.logger.log('Demo organization: candidate email not sent');
      return;
    }
    try {
      await this.email.send(message);
    } catch (error) {
      this.logger.error(
        `Candidate email failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }
  }
}
