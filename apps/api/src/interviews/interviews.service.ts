import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  assertTransition,
  isTerminalStatus,
  MAGIC_LINK_TTL_SECONDS,
  type ApiEnv,
  type Interview,
  type InterviewDetail,
  type InterviewInput,
  type Locale,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import { ApiError, conflict, notFound } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';
import { candidateInvitationEmail } from '../email/templates.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';

const interviewNotFound = () => notFound('Interview not found');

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

  async list(): Promise<{ items: Interview[] }> {
    const rows = await this.db.tenant((tx) =>
      tx.interview.findMany({
        include: interviewInclude,
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
    );
    return { items: rows.map(toInterview) };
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
      select: { id: true },
    });
    if (candidate === null) throw notFound('Candidate not found');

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
      assertTransition(current.status, 'CANCELLED');
      // Condicionado al estado leído: una transición concurrente no se pisa.
      const updated = await tx.interview.updateMany({
        where: { id: interviewId, status: current.status },
        data: { status: 'CANCELLED' },
      });
      if (updated.count !== 1) throw conflict('The interview changed, try again');
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'interview.cancelled',
        targetType: 'Interview',
        targetId: interviewId,
        before: { status: current.status },
        after: { status: 'CANCELLED' },
      });
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interviewId },
        include: interviewInclude,
      });
      return toInterview(row);
    });
  }

  /** Nuevo magic link (el anterior deja de funcionar al cambiar el hash) y nuevo correo. */
  async resend(auth: AuthContext, interviewId: string): Promise<IssuedInterview> {
    const link = newMagicLink();
    const { interview, mail } = await this.db.tenant(async (tx) => {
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
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'interview.link_resent',
        targetType: 'Interview',
        targetId: interviewId,
        after: { linkExpiresAt: link.expiresAt.toISOString() },
      });
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interviewId },
        include: interviewInclude,
      });
      return { interview: toInterview(row), mail: await loadInvitationMail(tx, interviewId) };
    });

    const magicLink = this.magicLinkUrl(link.token);
    const demo = await this.policy.isDemo(auth.orgId);
    await this.sendInvitation(mail, magicLink, link.expiresAt, demo);
    return { interview, magicLink, demo };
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
    if (demo) {
      this.logger.log('Demo organization: invitation email not sent');
      return;
    }
    try {
      await this.email.send(candidateInvitationEmail({ ...mail, link, expiresAt }));
    } catch (error) {
      this.logger.error(
        `Invitation email failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }
  }
}
