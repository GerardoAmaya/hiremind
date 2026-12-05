import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  APPLICATION_LINKS_MAX,
  CAREERS_CONSENT_VERSION,
  chooseCvLanguage,
  type ApiEnv,
  type CandidateAccountApplied,
  type CandidateAccountApply,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import { CareersMetricsService } from '../careers/careers-metrics.service.js';
import { CareersPublicService } from '../careers/careers-public.service.js';
import { ApiError, badRequest, conflict, notFound } from '../common/api-error.js';
import { RateLimiter, type RateLimitRule } from '../common/rate-limit/rate-limiter.js';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { accountApplicationReceiptEmail } from '../email/candidate-account-templates.js';
import { EmailService } from '../email/email.service.js';
import { applicationCvKey, StorageService } from '../storage/storage.service.js';
import { candidateApplicationSelect, toCandidateApplication } from './candidate-account.service.js';
import { adoptLegacyCv } from './legacy-cv.js';

/** Aplicaciones con la cuenta por hora (además del límite por IP de careersApply y Turnstile). */
export const ACCOUNT_APPLY_RULE: RateLimitRule = { limit: 10, windowSeconds: 60 * 60 };

const tooManyRequestsError = () => new ApiError(429, 'rate_limited', 'Too many requests');
const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');
const PUBLIC_WHERE = { published: true, status: 'OPEN' } as const;

/**
 * "Aplicar con mi perfil": crea la aplicación en la empresa EXACTAMENTE como el formulario público
 * (Application + Candidate en su tenant, perfil con IA según la cuota de la empresa). El correo ya
 * está verificado por la cuenta, así que se salta la confirmación por correo; Turnstile y los
 * límites siguen aplicando. El CV se COPIA a una llave nueva de la empresa: nunca se comparte la
 * llave de la cuenta entre tenants. Va el CV del idioma de la vacante (si falta, el otro) o el que
 * la persona eligió (`cvLanguage`); la empresa solo recibe el PDF, igual que antes.
 */
@Injectable()
export class CandidateApplyService {
  private readonly logger = new Logger('CandidateApply');

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly careers: CareersPublicService,
    private readonly limiter: RateLimiter,
    private readonly email: EmailService,
    private readonly metrics: CareersMetricsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async apply(
    accountId: string,
    slug: string,
    jobId: string,
    input: CandidateAccountApply,
    ip: string,
    now = new Date(),
  ): Promise<CandidateAccountApplied> {
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) throw notFound();
    const job = await this.db.asOrg(org.id, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, ...PUBLIC_WHERE },
        select: { id: true, title: true, language: true },
      }),
    );
    if (job === null) throw notFound();
    if (input.consentVersion !== CAREERS_CONSENT_VERSION) {
      throw badRequest('The consent version is outdated');
    }
    await this.careers.assertCaptcha(input.turnstileToken, ip);
    const limit = await this.limiter.hit(`careersApplyAccount:${accountId}`, ACCOUNT_APPLY_RULE);
    if (!limit.allowed) throw tooManyRequestsError();

    // Antes de elegir el CV se reconcilia el CV único obsoleto (ver adoptLegacyCv).
    const { account, stale } = await this.db.candidateAccount(accountId, async (tx) => ({
      stale: (await adoptLegacyCv(tx, accountId)) ?? [],
      account: await tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: {
          name: true,
          email: true,
          links: true,
          cvs: { select: { language: true, key: true, sizeBytes: true } },
        },
      }),
    }));
    for (const key of stale) {
      await this.storage.delete(key).catch(() => {
        this.logger.warn('Could not delete a superseded candidate CV');
      });
    }
    if (account === null) throw notFound();
    if (account.cvs.length === 0) throw badRequest('A CV is required to apply with your profile');
    const cvLanguage = chooseCvLanguage(
      account.cvs.map((cv) => cv.language),
      job.language,
      input.cvLanguage,
    );
    const cv = account.cvs.find((item) => item.language === cvLanguage);
    if (cv === undefined) throw badRequest('Your profile has no CV in the selected language');
    if (account.name.trim().length < 2) throw badRequest('Your profile needs a name');

    const existing = await this.db.asOrg(org.id, (tx) =>
      tx.application.findUnique({
        where: {
          organizationId_jobId_email: {
            organizationId: org.id,
            jobId: job.id,
            email: account.email,
          },
        },
        select: { id: true, status: true, cvKey: true },
      }),
    );
    if (existing !== null && existing.status !== 'PENDING_CONFIRMATION') {
      throw conflict('You already applied to this job');
    }
    // El envío como invitado ya sumó a "submissions": al reemplazarlo no se cuenta dos veces.
    const replacedPending = existing !== null;
    if (existing !== null) {
      // Una aplicación como invitado sin confirmar con el mismo correo: la reemplaza esta. Primero
      // la fila (condicional): si el link de confirmación ganó entretanto, su CV ya es del
      // candidato de la empresa y no se toca; solo se borra el objeto si la fila se borró.
      const removed = await this.db.asOrg(org.id, (tx) =>
        tx.application.deleteMany({ where: { id: existing.id, status: 'PENDING_CONFIRMATION' } }),
      );
      if (removed.count !== 1) throw conflict('You already applied to this job');
      if (existing.cvKey !== null) {
        await this.storage.delete(existing.cvKey).catch(() => {
          this.logger.warn('Could not delete a replaced pending application CV');
        });
      }
    }

    // Copia del CV a una llave aleatoria de la empresa (otra llave, otro tenant).
    const bytes = await this.storage.get(cv.key);
    const key = applicationCvKey(org.id);
    await this.storage.put({
      key,
      body: bytes,
      contentType: 'application/pdf',
      contentDisposition: 'inline; filename="cv.pdf"',
    });

    const deletionToken = generateOpaqueToken();
    let outcome: Awaited<ReturnType<CareersPublicService['attachCandidate']>>;
    let applicationId: string;
    try {
      ({ outcome, applicationId } = await this.db.asOrg(org.id, async (tx) => {
        const created = await tx.application.create({
          data: {
            organizationId: org.id,
            jobId: job.id,
            name: account.name.trim().slice(0, 120),
            email: account.email,
            links: account.links.slice(0, APPLICATION_LINKS_MAX),
            motivation: input.motivation ?? null,
            locale: input.locale,
            cvKey: key,
            cvSizeBytes: cv.sizeBytes,
            consentVersion: input.consentVersion,
            consentedAt: now,
            confirmTokenHash: null,
            confirmExpiresAt: now,
            deletionTokenHash: hashToken(deletionToken),
            candidateAccountId: accountId,
            jobTitleSnapshot: job.title,
            organizationNameSnapshot: org.name,
            organizationSlugSnapshot: org.slug,
          },
          select: {
            id: true,
            organizationId: true,
            name: true,
            email: true,
            cvKey: true,
            cvSizeBytes: true,
          },
        });
        await audit(tx, {
          organizationId: org.id,
          actorId: null,
          action: 'application.submitted',
          targetType: 'Application',
          targetId: created.id,
          after: { jobId: job.id, via: 'candidate_account' },
        });
        // Mismo paso que el link del correo: pasa a NEW y crea o vincula el candidato.
        const attached = await this.careers.attachCandidate(tx, created, now);
        return { outcome: attached, applicationId: created.id };
      }));
    } catch (error) {
      await this.storage.delete(key).catch(() => {
        this.logger.warn('Could not delete an orphan account application CV');
      });
      if (isUniqueViolation(error)) throw conflict('You already applied to this job');
      throw error;
    }
    if (outcome === null) throw conflict('You already applied to this job');
    // Métricas: con la cuenta, enviar ya confirma (el correo lo verificó la cuenta). Si reemplazó
    // una aplicación de invitado sin confirmar, ese envío ya estaba contado.
    if (!replacedPending) await this.metrics.increment(org.id, job.id, 'submissions', now);
    await this.metrics.increment(org.id, job.id, 'confirmations', now);

    if (outcome.orphanKey !== null) {
      await this.storage.delete(outcome.orphanKey).catch(() => {
        this.logger.warn('Could not delete a duplicate application CV');
      });
    }
    if (outcome.needsProfile) {
      await this.careers.queueProfile(org.id, outcome.candidateId, applicationId);
    }

    const base = this.env.WEB_BASE_URL;
    await this.email
      .send(
        accountApplicationReceiptEmail({
          to: account.email,
          language: input.locale,
          applicantName: account.name,
          organizationName: org.name,
          jobTitle: job.title,
          applicationsLink: `${base}/candidate/applications`,
          deletionLink: `${base}/careers/delete#${deletionToken}`,
        }),
      )
      .catch((error: unknown) => {
        this.logger.warn(`Account application receipt failed (${errorName(error)})`);
      });

    const row = await this.db.candidateAccount(accountId, (tx) =>
      tx.application.findFirst({
        where: { id: applicationId, candidateAccountId: accountId },
        select: candidateApplicationSelect,
      }),
    );
    if (row === null) throw notFound();
    return {
      status: 'submitted',
      application: toCandidateApplication(row),
      cvLanguage: cv.language,
    };
  }
}
