import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  APPLICATION_CONFIRM_TTL_SECONDS,
  CAREERS_CONSENT_VERSION,
  PUBLIC_JOB_EXCERPT_MAX,
  type ApiEnv,
  type ApplicationConfirmed,
  type ApplicationForm,
  type PublicCareersPage,
  type PublicJobDetail,
  type PublicJobSummary,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import { badRequest, captchaFailed, notFound } from '../common/api-error.js';
import { Prisma } from '../generated/prisma/client.js';
import { RateLimiter, type RateLimitRule } from '../common/rate-limit/rate-limiter.js';
import { API_ENV } from '../config.js';
import { CV_PROFILE_JOB, type CvProfileJob } from '../candidates/cv-profile.processor.js';
import { AiQuotaService } from '../ai/ai.providers.js';
import { DbService, type Tx } from '../db/db.service.js';
import { TurnstileVerifier } from '../demo/turnstile.js';
import { EmailService } from '../email/email.service.js';
import { applicationConfirmationEmail } from '../email/templates.js';
import { JobQueue } from '../queue/job-queue.js';
import { RetentionService } from '../report/retention.service.js';
import { applicationCvKey, StorageService } from '../storage/storage.service.js';

/** Correos de confirmación por dirección y hora (anti email-bombing). Excedido = respuesta neutra. */
export const APPLY_EMAIL_RULE: RateLimitRule = { limit: 3, windowSeconds: 60 * 60 };

const pageNotFound = () => notFound('Not found');
const invalidLink = () => badRequest('Invalid or expired link');
const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

export type CaptchaMode = 'verify' | 'bypass' | 'reject';

/**
 * Turnstile del formulario: con secreto se verifica siempre; sin secreto, producción rechaza
 * (falla cerrada) y fuera de producción solo pasa con CAREERS_TURNSTILE_BYPASS (que el esquema
 * de entorno prohíbe en producción).
 */
export function careersCaptchaMode(
  env: Pick<ApiEnv, 'NODE_ENV' | 'TURNSTILE_SECRET_KEY' | 'CAREERS_TURNSTILE_BYPASS'>,
): CaptchaMode {
  if (env.TURNSTILE_SECRET_KEY !== undefined) return 'verify';
  if (env.NODE_ENV === 'production') return 'reject';
  return env.CAREERS_TURNSTILE_BYPASS ? 'bypass' : 'reject';
}

/** Extracto de la descripción: primera parte en una línea, cortado por palabra. */
export function excerpt(description: string, max = PUBLIC_JOB_EXCERPT_MAX): string {
  const flat = description
    .replace(/[#*_`>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const publicJobSelect = {
  id: true,
  title: true,
  description: true,
  category: true,
  level: true,
  language: true,
  stack: true,
  updatedAt: true,
} as const;

interface PublicJobRow {
  id: string;
  title: string;
  description: string;
  category: PublicJobSummary['category'];
  level: PublicJobSummary['level'];
  language: PublicJobSummary['language'];
  stack: string[];
  updatedAt: Date;
}

function toSummary(row: PublicJobRow): PublicJobSummary {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    level: row.level,
    language: row.language,
    stack: row.stack.slice(0, 12),
    excerpt: excerpt(row.description),
    postedAt: row.updatedAt.toISOString(),
  };
}

/** Solo vacantes publicadas Y abiertas: el único filtro que decide qué es público. */
const PUBLIC_WHERE = { published: true, status: 'OPEN' } as const;

export interface ApplyFile {
  bytes: Uint8Array;
}

/**
 * Página pública de empleos y ciclo de vida de la aplicación del lado del aspirante: alta neutra,
 * confirmación por correo (token de un solo uso que vence) y borrado de sus datos.
 */
@Injectable()
export class CareersPublicService {
  private readonly logger = new Logger('Careers');

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly email: EmailService,
    private readonly queue: JobQueue,
    private readonly quota: AiQuotaService,
    private readonly limiter: RateLimiter,
    private readonly turnstile: TurnstileVerifier,
    private readonly retention: RetentionService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async page(slug: string): Promise<PublicCareersPage> {
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) throw pageNotFound();
    const jobs = await this.db.asOrg(org.id, (tx) =>
      tx.job.findMany({
        where: PUBLIC_WHERE,
        select: publicJobSelect,
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
    );
    return { organization: { name: org.name, slug: org.slug }, jobs: jobs.map(toSummary) };
  }

  async job(slug: string, jobId: string): Promise<PublicJobDetail> {
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) throw pageNotFound();
    const row = await this.db.asOrg(org.id, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, ...PUBLIC_WHERE },
        select: { ...publicJobSelect, evaluationMode: true },
      }),
    );
    if (row === null) throw pageNotFound();
    const { id, title, category, level, language, stack, postedAt } = toSummary(row);
    return {
      organization: { name: org.name, slug: org.slug },
      job: {
        id,
        title,
        category,
        level,
        language,
        stack,
        postedAt,
        description: row.description,
        process: row.evaluationMode,
      },
      consentVersion: CAREERS_CONSENT_VERSION,
    };
  }

  private async assertCaptcha(token: string | undefined, ip: string): Promise<void> {
    const mode = careersCaptchaMode(this.env);
    if (mode === 'bypass') return;
    const secret = this.env.TURNSTILE_SECRET_KEY;
    if (mode === 'reject' || secret === undefined || token === undefined) throw captchaFailed();
    if (!(await this.turnstile.verify(secret, token, ip))) throw captchaFailed();
  }

  /**
   * Alta de una aplicación. Si la vacante es pública y el formulario válido, la respuesta es la
   * misma pase lo que pase después (nueva, duplicada, correo limitado o SMTP caído): nadie puede
   * saber desde fuera si un correo ya aplicó.
   */
  async apply(
    slug: string,
    jobId: string,
    form: ApplicationForm,
    file: ApplyFile,
    ip: string,
    now = new Date(),
  ): Promise<void> {
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) throw pageNotFound();
    const job = await this.db.asOrg(org.id, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, ...PUBLIC_WHERE },
        select: { id: true, title: true },
      }),
    );
    if (job === null) throw pageNotFound();
    await this.assertCaptcha(form.turnstileToken, ip);

    // Por dirección de correo (hash: sin PII en memoria). Excedido: neutro y sin correo.
    const byEmail = await this.limiter.hit(
      `careersApplyEmail:${hashToken(form.email)}`,
      APPLY_EMAIL_RULE,
    );
    if (!byEmail.allowed) return;

    const confirmToken = generateOpaqueToken();
    const deletionToken = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + APPLICATION_CONFIRM_TTL_SECONDS * 1000);
    const tokens = {
      confirmTokenHash: hashToken(confirmToken),
      deletionTokenHash: hashToken(deletionToken),
      confirmExpiresAt: expiresAt,
    };

    const existing = await this.db.asOrg(org.id, (tx) =>
      tx.application.findUnique({
        where: {
          organizationId_jobId_email: { organizationId: org.id, jobId: job.id, email: form.email },
        },
        select: {
          id: true,
          status: true,
          confirmExpiresAt: true,
          cvKey: true,
          name: true,
          locale: true,
        },
      }),
    );

    let mailName = form.name;
    let mailLocale = form.locale;
    if (existing !== null && existing.status !== 'PENDING_CONFIRMATION') {
      // Ya confirmada: nada que hacer ni que contar.
      return;
    }
    if (existing !== null && existing.confirmExpiresAt > now) {
      // Pendiente y vigente: se renuevan los links (el correo anterior pudo perderse). Se conserva
      // el CV y los datos originales; lo nuevo no se guarda.
      const rotated = await this.db.asOrg(org.id, (tx) =>
        tx.application.updateMany({
          where: { id: existing.id, status: 'PENDING_CONFIRMATION' },
          data: tokens,
        }),
      );
      if (rotated.count !== 1) return;
      mailName = existing.name;
      mailLocale = existing.locale;
    } else {
      if (existing !== null) {
        // Pendiente vencida que la purga aún no tomó: se reemplaza por la nueva.
        if (existing.cvKey !== null) await this.storage.delete(existing.cvKey);
        await this.db.asOrg(org.id, (tx) =>
          tx.application.deleteMany({
            where: { id: existing.id, status: 'PENDING_CONFIRMATION' },
          }),
        );
      }
      const key = applicationCvKey(org.id);
      await this.storage.put({
        key,
        body: file.bytes,
        contentType: 'application/pdf',
        contentDisposition: 'inline; filename="cv.pdf"',
      });
      try {
        await this.db.asOrg(org.id, async (tx) => {
          const created = await tx.application.create({
            data: {
              organizationId: org.id,
              jobId: job.id,
              name: form.name,
              email: form.email,
              links: form.links,
              motivation: form.motivation ?? null,
              locale: form.locale,
              cvKey: key,
              cvSizeBytes: file.bytes.byteLength,
              consentVersion: form.consentVersion,
              consentedAt: now,
              ...tokens,
            },
            select: { id: true },
          });
          // Sin datos personales: solo ids.
          await audit(tx, {
            organizationId: org.id,
            actorId: null,
            action: 'application.submitted',
            targetType: 'Application',
            targetId: created.id,
            after: { jobId: job.id },
          });
        });
      } catch (error) {
        await this.storage.delete(key).catch(() => {
          this.logger.warn('Could not delete orphan application CV');
        });
        // Carrera con otra alta del mismo correo: misma respuesta neutra.
        if (isUniqueViolation(error)) return;
        throw error;
      }
    }

    const base = this.env.WEB_BASE_URL;
    // Fragmento (#): el token nunca viaja a un servidor ni queda en logs de acceso.
    const message = applicationConfirmationEmail({
      to: form.email,
      language: mailLocale,
      applicantName: mailName,
      organizationName: org.name,
      jobTitle: job.title,
      confirmLink: `${base}/careers/confirm#${confirmToken}`,
      deletionLink: `${base}/careers/delete#${deletionToken}`,
      expiresAt,
    });
    await this.email.send(message).catch((error: unknown) => {
      // Sin el correo ni el token en el log. El aspirante puede volver a aplicar (renueva el link).
      this.logger.warn(`Application confirmation email failed (${errorName(error)})`);
    });
  }

  /**
   * Confirma el correo (token de un solo uso). Recién aquí la aplicación existe para la empresa:
   * se crea o vincula el candidato (source = APPLICATION), el CV pasa a él y se encola la
   * extracción del perfil si hay cuota de IA; sin cuota queda en cola (nunca se salta la cuota).
   */
  async confirm(token: string, now = new Date()): Promise<ApplicationConfirmed> {
    const outcome = await this.db.authFlow(async (tx, ctx) => {
      await ctx.set({ lookupHash: hashToken(token) });
      const app = await tx.application.findUnique({
        where: { confirmTokenHash: hashToken(token) },
        select: {
          id: true,
          organizationId: true,
          status: true,
          confirmExpiresAt: true,
          name: true,
          email: true,
          cvKey: true,
          cvSizeBytes: true,
        },
      });
      if (app?.status !== 'PENDING_CONFIRMATION' || app.confirmExpiresAt <= now) return null;
      await ctx.set({ orgId: app.organizationId, lookupHash: undefined });
      return this.attachCandidate(tx, app, now);
    });
    if (outcome === null) throw invalidLink();

    if (outcome.orphanKey !== null) {
      await this.storage.delete(outcome.orphanKey).catch(() => {
        this.logger.warn('Could not delete a duplicate application CV');
      });
    }
    if (outcome.needsProfile)
      await this.queueProfile(outcome.organizationId, outcome.candidateId, outcome.applicationId);
    return {
      status: 'confirmed',
      organizationName: outcome.organizationName,
      jobTitle: outcome.jobTitle,
    };
  }

  private async attachCandidate(
    tx: Tx,
    app: {
      id: string;
      organizationId: string;
      name: string;
      email: string;
      cvKey: string | null;
      cvSizeBytes: number | null;
    },
    now: Date,
  ) {
    // Reclamo atómico del token: con dos clics a la vez, solo uno cambia la fila (un solo uso).
    const claimed = await tx.application.updateMany({
      where: { id: app.id, status: 'PENDING_CONFIRMATION' },
      data: { status: 'NEW', confirmedAt: now, confirmTokenHash: null },
    });
    if (claimed.count !== 1) return null;
    const details = await tx.application.findUniqueOrThrow({
      where: { id: app.id },
      select: { job: { select: { title: true } }, organization: { select: { name: true } } },
    });
    const existing = await tx.candidate.findUnique({
      where: { organizationId_email: { organizationId: app.organizationId, email: app.email } },
      select: { id: true, cvKey: true },
    });
    let candidateId: string;
    let needsProfile = false;
    let orphanKey: string | null = null;
    if (existing === null) {
      const created = await tx.candidate.create({
        data: {
          organizationId: app.organizationId,
          name: app.name,
          email: app.email,
          cvKey: app.cvKey,
          cvSizeBytes: app.cvSizeBytes,
          profileStatus: 'PENDING',
          source: 'APPLICATION',
        },
        select: { id: true },
      });
      candidateId = created.id;
      needsProfile = app.cvKey !== null;
    } else {
      candidateId = existing.id;
      if (existing.cvKey === null && app.cvKey !== null) {
        // El candidato ya existía sin CV (purgado o nunca subido): toma el de la aplicación.
        await tx.candidate.update({
          where: { id: existing.id },
          data: { cvKey: app.cvKey, cvSizeBytes: app.cvSizeBytes, profileStatus: 'PENDING' },
        });
        needsProfile = true;
      } else {
        // Ya tiene CV y perfil: se conservan (sin gastar IA otra vez) y el PDF nuevo se borra.
        orphanKey = app.cvKey;
      }
    }
    await tx.application.update({
      where: { id: app.id },
      data: { candidateId, cvKey: null, cvSizeBytes: null },
    });
    await audit(tx, {
      organizationId: app.organizationId,
      actorId: null,
      action: 'application.confirmed',
      targetType: 'Application',
      targetId: app.id,
      after: { candidateId, newCandidate: existing === null },
    });
    return {
      organizationId: app.organizationId,
      applicationId: app.id,
      candidateId,
      needsProfile,
      orphanKey,
      organizationName: details.organization.name,
      jobTitle: details.job.title,
    };
  }

  /**
   * Encola la extracción del perfil solo si la empresa tiene cuota de IA. Sin cuota (o con la
   * empresa suspendida) la aplicación queda marcada y el barrido lo reintenta: falla cerrada.
   */
  async queueProfile(
    organizationId: string,
    candidateId: string,
    applicationId: string,
  ): Promise<boolean> {
    let available = true;
    try {
      await this.quota.assertAvailable(organizationId);
    } catch {
      available = false;
    }
    if (available) {
      try {
        const job: CvProfileJob = { organizationId, candidateId };
        await this.queue.enqueue(CV_PROFILE_JOB, job);
      } catch (error) {
        this.logger.warn(`Could not enqueue a CV profile (${errorName(error)})`);
        available = false;
      }
    }
    await this.db.asOrg(organizationId, (tx) =>
      tx.application.updateMany({
        where: { id: applicationId },
        data: { profileDeferred: !available },
      }),
    );
    return available;
  }

  /**
   * "Borrar mis datos" desde el link del correo. Borra todas las aplicaciones de ese correo en la
   * empresa (y sus CV), el CV y el perfil del candidato, y pide la purga de sus entrevistas con el
   * mecanismo de siempre (RetentionService). Si el candidato no tenía entrevistas, se borra entero.
   */
  async deleteData(token: string): Promise<void> {
    const found = await this.db.authFlow(async (tx, ctx) => {
      await ctx.set({ lookupHash: hashToken(token) });
      return tx.application.findUnique({
        where: { deletionTokenHash: hashToken(token) },
        select: { organizationId: true, email: true },
      });
    });
    if (found === null) throw invalidLink();
    const { organizationId, email } = found;

    const plan = await this.db.asOrg(organizationId, async (tx) => {
      const apps = await tx.application.findMany({
        where: { email },
        select: { id: true, cvKey: true },
      });
      const candidate = await tx.candidate.findUnique({
        where: { organizationId_email: { organizationId, email } },
        select: { id: true, cvKey: true, interviews: { select: { id: true, dataPurgedAt: true } } },
      });
      return { apps, candidate };
    });

    const keys = [...plan.apps.map((a) => a.cvKey), plan.candidate?.cvKey ?? null].filter(
      (k): k is string => k !== null,
    );
    for (const key of keys) await this.storage.delete(key);

    const interviewIds = (plan.candidate?.interviews ?? [])
      .filter((i) => i.dataPurgedAt === null)
      .map((i) => i.id);
    await this.db.asOrg(organizationId, async (tx) => {
      await tx.application.deleteMany({ where: { email } });
      let candidateDeleted = false;
      if (plan.candidate !== null) {
        if (plan.candidate.interviews.length === 0) {
          await tx.candidate.deleteMany({ where: { id: plan.candidate.id } });
          candidateDeleted = true;
        } else {
          await tx.candidate.update({
            where: { id: plan.candidate.id },
            data: {
              cvKey: null,
              cvSizeBytes: null,
              profile: Prisma.DbNull,
              profilePromptRef: null,
            },
          });
          if (interviewIds.length > 0) {
            await tx.interview.updateMany({
              where: { id: { in: interviewIds }, dataDeletionRequestedAt: null },
              data: { dataDeletionRequestedAt: new Date() },
            });
          }
        }
      }
      // Sin datos personales: solo conteos.
      await audit(tx, {
        organizationId,
        actorId: null,
        action: 'application.data_deleted',
        targetType: 'Candidate',
        ...(plan.candidate === null ? {} : { targetId: plan.candidate.id }),
        after: {
          applications: plan.apps.length,
          files: keys.length,
          candidateDeleted,
          interviewsScheduled: interviewIds.length,
        },
      });
    });
    for (const interviewId of interviewIds) {
      await this.retention.schedulePurge(organizationId, interviewId).catch((error: unknown) => {
        // dataDeletionRequestedAt ya quedó marcado: la retención diaria lo toma igual.
        this.logger.warn(`Could not schedule an interview purge (${errorName(error)})`);
      });
    }
  }
}
