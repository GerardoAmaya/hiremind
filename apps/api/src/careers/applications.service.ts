import { Injectable } from '@nestjs/common';
import {
  candidateProfileSchema,
  type Application,
  type ApplicationListQuery,
  type ApplicationSummary,
  type CareersSettings,
  type CareersSettingsInput,
  type Job,
  type Page,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/guards.js';
import { conflict, demoFeatureDisabled, notFound } from '../common/api-error.js';
import { keysetAfter, keysetOrder, keysetTake, toPage } from '../common/pagination.js';
import { DbService, type Tx } from '../db/db.service.js';
import { InterviewsService, type IssuedInterview } from '../interviews/interviews.service.js';
import { toJob, withLockCount } from '../jobs/jobs.service.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { computeFit } from './fit.js';
import { brandOf, profileOf } from './careers-profile.js';

const applicationNotFound = () => notFound('Application not found');

const applicationInclude = {
  job: { select: { title: true, stack: true, level: true } },
  candidate: { select: { cvKey: true, profileStatus: true, profile: true, archivedAt: true } },
} as const;

interface ApplicationRow {
  id: string;
  jobId: string;
  candidateId: string | null;
  interviewId: string | null;
  status: string;
  name: string;
  email: string;
  links: string[];
  motivation: string | null;
  locale: Application['locale'];
  createdAt: Date;
  confirmedAt: Date | null;
  reviewedAt: Date | null;
  decidedAt: Date | null;
  profileDeferred: boolean;
  job: { title: string; stack: string[]; level: Job['level'] };
  candidate: {
    cvKey: string | null;
    profileStatus: Application['profileStatus'];
    profile: unknown;
    archivedAt: Date | null;
  } | null;
}

/** Estados visibles para la empresa: una aplicación sin confirmar no existe (ni en conteos). */
const INBOX_STATUSES = ['NEW', 'REVIEWED', 'INVITED', 'REJECTED'] as const;

function isInboxStatus(status: string): status is Application['status'] {
  return (INBOX_STATUSES as readonly string[]).includes(status);
}

export function toApplication(row: ApplicationRow): Application {
  if (!isInboxStatus(row.status) || row.confirmedAt === null) throw applicationNotFound();
  const parsed =
    row.candidate?.profile == null ? null : candidateProfileSchema.safeParse(row.candidate.profile);
  const profile = parsed?.success === true ? parsed.data : null;
  return {
    id: row.id,
    jobId: row.jobId,
    jobTitle: row.job.title,
    candidateId: row.candidateId,
    candidateArchived: row.candidate?.archivedAt != null,
    interviewId: row.interviewId,
    status: row.status,
    name: row.name,
    email: row.email,
    links: row.links,
    motivation: row.motivation,
    locale: row.locale,
    submittedAt: row.createdAt.toISOString(),
    confirmedAt: row.confirmedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    hasCv: row.candidate?.cvKey != null,
    profileStatus: row.candidate?.profileStatus ?? null,
    profile,
    profileQueued: row.profileDeferred,
    fit: computeFit(row.job, profile),
  };
}

export interface InvitedApplication {
  application: Application;
  issued: IssuedInterview;
}

/**
 * Bandeja de aplicaciones de la empresa, publicación de vacantes y slug de la página pública.
 * Todo va por db.tenant (extensión + RLS): una fila de otra empresa simplemente no existe (404).
 */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly db: DbService,
    private readonly interviews: InterviewsService,
    private readonly policy: OrgPolicyService,
  ) {}

  /**
   * Página de la bandeja (confirmadas, la confirmación más nueva primero) con los filtros de vacante
   * y estado. Las de la bandeja siempre tienen confirmedAt (toApplication lo exige).
   */
  async list(query: ApplicationListQuery): Promise<Page<Application>> {
    const rows = await this.db.tenant((tx) =>
      tx.application.findMany({
        where: {
          AND: [
            {
              status: query.status ?? { in: [...INBOX_STATUSES] },
              confirmedAt: { not: null },
              ...(query.jobId === undefined ? {} : { jobId: query.jobId }),
            },
            keysetAfter(query.cursor, 'confirmedAt'),
          ],
        },
        include: applicationInclude,
        orderBy: keysetOrder('confirmedAt'),
        take: keysetTake(query),
      }),
    );
    return toPage(rows, query, (r) => r.confirmedAt ?? r.createdAt, toApplication);
  }

  async summary(): Promise<ApplicationSummary> {
    const newCount = await this.db.tenant((tx) =>
      tx.application.count({ where: { status: 'NEW' } }),
    );
    return { newCount };
  }

  private async load(tx: Tx, applicationId: string): Promise<ApplicationRow> {
    const row = await tx.application.findUnique({
      where: { id: applicationId },
      include: applicationInclude,
    });
    if (row === null || !isInboxStatus(row.status)) throw applicationNotFound();
    return row;
  }

  async get(applicationId: string): Promise<Application> {
    return toApplication(await this.db.tenant((tx) => this.load(tx, applicationId)));
  }

  /** NEW -> REVIEWED. En cualquier otro estado no cambia nada (idempotente). */
  async review(auth: AuthContext, applicationId: string): Promise<Application> {
    return this.db.tenant(async (tx) => {
      const current = await this.load(tx, applicationId);
      if (current.status !== 'NEW') return toApplication(current);
      await tx.application.updateMany({
        where: { id: applicationId, status: 'NEW' },
        data: { status: 'REVIEWED', reviewedAt: new Date() },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'application.reviewed',
        targetType: 'Application',
        targetId: applicationId,
      });
      return toApplication(await this.load(tx, applicationId));
    });
  }

  /**
   * Descartar en la bandeja (antes de invitar): estado propio REJECTED de la aplicación. No
   * archiva al candidato (puede tener otras aplicaciones o entrevistas). Una aplicación ya
   * invitada se decide desde su entrevista.
   */
  async reject(auth: AuthContext, applicationId: string): Promise<Application> {
    return this.db.tenant(async (tx) => {
      const current = await this.load(tx, applicationId);
      if (current.status === 'REJECTED') return toApplication(current);
      if (current.status === 'INVITED') {
        throw conflict('The application has an interview; decide on the interview instead');
      }
      const now = new Date();
      await tx.application.updateMany({
        where: { id: applicationId, status: { in: ['NEW', 'REVIEWED'] } },
        data: {
          status: 'REJECTED',
          reviewedAt: current.reviewedAt ?? now,
          decidedAt: now,
          decidedById: auth.userId,
        },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'application.rejected',
        targetType: 'Application',
        targetId: applicationId,
        before: { status: current.status },
        after: { status: 'REJECTED' },
      });
      return toApplication(await this.load(tx, applicationId));
    });
  }

  /**
   * Invitar a entrevista: reutiliza la creación de siempre (cuota diaria, vacante abierta, una
   * entrevista activa por candidato y vacante, correo con el magic link) y vincula la entrevista.
   */
  async invite(auth: AuthContext, applicationId: string): Promise<InvitedApplication> {
    const current = await this.db.tenant((tx) => this.load(tx, applicationId));
    if (current.status !== 'NEW' && current.status !== 'REVIEWED') {
      throw conflict('The application cannot be invited in its current state');
    }
    if (current.candidateId === null) throw conflict('The application has no candidate');
    const issued = await this.interviews.create(auth, {
      jobId: current.jobId,
      candidateId: current.candidateId,
    });
    const application = await this.db.tenant(async (tx) => {
      const now = new Date();
      await tx.application.updateMany({
        where: { id: applicationId, status: { in: ['NEW', 'REVIEWED'] } },
        data: {
          status: 'INVITED',
          interviewId: issued.interview.id,
          reviewedAt: current.reviewedAt ?? now,
          decidedAt: now,
          decidedById: auth.userId,
        },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'application.invited',
        targetType: 'Application',
        targetId: applicationId,
        after: { interviewId: issued.interview.id },
      });
      return toApplication(await this.load(tx, applicationId));
    });
    return { application, issued };
  }

  // ---------- Publicación y página pública ----------

  /** Publicar exige la vacante OPEN; despublicar siempre se puede. Nunca en una demo. */
  async publish(auth: AuthContext, jobId: string, published: boolean): Promise<Job> {
    if (await this.policy.isDemo(auth.orgId)) throw demoFeatureDisabled();
    return this.db.tenant(async (tx) => {
      const current = await tx.job.findUnique({
        where: { id: jobId },
        select: { status: true, published: true, publishedAt: true },
      });
      if (current === null) throw notFound('Job not found');
      if (published && current.status !== 'OPEN') {
        throw conflict('Only an open job can be published');
      }
      // publishedAt es la fecha de publicación original (datePosted): se fija la primera vez y
      // despublicar o editar no la cambia. Al cerrarse la vacante se borra (ver JobsService.update).
      const row = await tx.job.update({
        where: { id: jobId },
        data: {
          published,
          ...(published ? { publishedAt: current.publishedAt ?? new Date() } : {}),
        },
        include: withLockCount,
      });
      if (current.published !== published) {
        await audit(tx, {
          organizationId: auth.orgId,
          actorId: auth.userId,
          action: published ? 'job.published' : 'job.unpublished',
          targetType: 'Job',
          targetId: jobId,
        });
      }
      return toJob(row);
    });
  }

  async careersSettings(auth: AuthContext): Promise<CareersSettings> {
    return this.db.tenant(async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: auth.orgId },
        select: { slug: true, isDemo: true },
      });
      const publishedJobs = await tx.job.count({ where: { published: true, status: 'OPEN' } });
      const profile = await tx.careersProfile.findUnique({
        where: { organizationId: auth.orgId },
      });
      return {
        slug: org.slug,
        publishedJobs,
        available: !org.isDemo,
        profile: profileOf(profile),
        brand: brandOf(profile),
      };
    });
  }

  /** Solo OWNER (en el controlador). Slug único: uno en uso es 409 sin decir de quién. */
  async updateCareersSettings(
    auth: AuthContext,
    input: CareersSettingsInput,
  ): Promise<CareersSettings> {
    if (await this.policy.isDemo(auth.orgId)) throw demoFeatureDisabled();
    try {
      await this.db.tenant(async (tx) => {
        const current = await tx.organization.findUniqueOrThrow({
          where: { id: auth.orgId },
          select: { slug: true },
        });
        if (current.slug === input.slug) return;
        await tx.organization.update({ where: { id: auth.orgId }, data: { slug: input.slug } });
        await audit(tx, {
          organizationId: auth.orgId,
          actorId: auth.userId,
          action: 'organization.slug_changed',
          targetType: 'Organization',
          targetId: auth.orgId,
          before: { slug: current.slug },
          after: { slug: input.slug },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('This address is already in use');
      throw error;
    }
    return this.careersSettings(auth);
  }
}
