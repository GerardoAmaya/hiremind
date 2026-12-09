import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  APPLICATION_CONFIRM_TTL_SECONDS,
  CAREERS_BENEFITS_SUMMARY_MAX,
  CAREERS_PAGE_JOBS_MAX,
  CAREERS_CONSENT_VERSION,
  CAREERS_SITEMAP_PAGE_SIZE,
  logoMimeTypeSchema,
  type CareersSitemapPage,
  type LogoMimeType,
  type PublicOrganization,
  PUBLIC_JOB_EXCERPT_MAX,
  type ApiEnv,
  type ApplicationConfirmed,
  type ApplicationForm,
  type BenefitSummary,
  type CareersEvent,
  type PublicCareersPage,
  type PublicJobDetail,
  type PublicJobSummary,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { notify } from '../notifications/notify.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import { badRequest, captchaFailed, notFound } from '../common/api-error.js';
import { ipRateKey } from '../common/client-ip.js';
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
import { locationOf, PUBLIC_SALARY_SELECT, publicSalaryOf } from '../jobs/job-posting.js';
import { GuestApplicationLinkService } from '../candidate-account/guest-application-link.service.js';
import {
  CareersMetricsService,
  shouldCount,
  type BeaconSignals,
} from './careers-metrics.service.js';
import { profileOf, publicBrandOf } from './careers-profile.js';

/** Correos de confirmación por dirección y hora (anti email-bombing). Excedido = respuesta neutra. */
export const APPLY_EMAIL_RULE: RateLimitRule = { limit: 3, windowSeconds: 60 * 60 };
/** Un mismo evento de métricas por origen, página y tipo cada 30 minutos (anti inflado). */
export const CAREERS_EVENT_ONCE_RULE: RateLimitRule = { limit: 1, windowSeconds: 30 * 60 };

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

/**
 * Normaliza un beneficio para compararlo: espacios recortados y colapsados (la etiqueta visible) y,
 * para la clave, en minúsculas y en forma NFC (" Seguro  médico " y "seguro médico" son el mismo).
 */
function benefitKey(label: string): { label: string; key: string } {
  const clean = label.replace(/\s+/g, ' ').trim();
  return { label: clean, key: clean.normalize('NFC').toLocaleLowerCase('es') };
}

/**
 * Beneficios de las vacantes de la página: cada etiqueta distinta (sin distinguir mayúsculas ni
 * espacios; se muestra como se escribió la primera vez) con en cuántas vacantes aparece, de más a
 * menos repetida (empates en el orden en que aparecieron) y hasta `max`. Pura: se prueba sola.
 */
export function summarizeBenefits(
  jobs: readonly { readonly benefits: readonly string[] }[],
  max = CAREERS_BENEFITS_SUMMARY_MAX,
): BenefitSummary[] {
  const found = new Map<string, { label: string; count: number; order: number }>();
  for (const job of jobs) {
    // Una vacante cuenta una vez cada beneficio aunque lo repita.
    const seen = new Set<string>();
    for (const raw of job.benefits) {
      const { label, key } = benefitKey(raw);
      if (key === '' || seen.has(key)) continue;
      seen.add(key);
      const entry = found.get(key);
      if (entry === undefined) found.set(key, { label, count: 1, order: found.size });
      else entry.count += 1;
    }
  }
  return [...found.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, max)
    .map(({ label, count }) => ({ label, count }));
}

/** Columnas de una vacante pública (lista y detalle). El salario solo pasa por publicSalaryOf. */
const publicJobSelect = {
  id: true,
  title: true,
  description: true,
  category: true,
  level: true,
  language: true,
  stack: true,
  updatedAt: true,
  publishedAt: true,
  workplaceType: true,
  employmentType: true,
  locationCountry: true,
  locationCity: true,
  evaluationMode: true,
  ...PUBLIC_SALARY_SELECT,
} as const;

/** Lista: además, los beneficios (solo para el resumen de la página; no salen por vacante). */
const publicListSelect = { ...publicJobSelect, benefits: true } as const;

interface PublicJobRow {
  id: string;
  title: string;
  description: string;
  category: PublicJobSummary['category'];
  level: PublicJobSummary['level'];
  language: PublicJobSummary['language'];
  stack: string[];
  updatedAt: Date;
  publishedAt: Date | null;
  workplaceType: PublicJobSummary['workplaceType'];
  employmentType: PublicJobSummary['employmentType'];
  locationCountry: string | null;
  locationCity: string | null;
  evaluationMode: NonNullable<PublicJobSummary['process']>;
  showSalary: boolean;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: NonNullable<PublicJobSummary['salary']>['period'] | null;
}

/** Campos públicos comunes a la lista y al detalle (sin el extracto). */
function toPublicBase(row: PublicJobRow): Omit<PublicJobSummary, 'excerpt'> {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    level: row.level,
    language: row.language,
    stack: row.stack.slice(0, 12),
    // Fecha de publicación original: editar la vacante no la cambia.
    // updatedAt solo queda de respaldo para una fila sin publishedAt.
    postedAt: (row.publishedAt ?? row.updatedAt).toISOString(),
    workplaceType: row.workplaceType,
    employmentType: row.employmentType,
    location: locationOf(row),
    process: row.evaluationMode,
    // El salario solo sale de la API si la empresa lo marcó como público (regla única).
    salary: publicSalaryOf(row),
  };
}

function toSummary(row: PublicJobRow): PublicJobSummary {
  return { ...toPublicBase(row), excerpt: excerpt(row.description) };
}

/** Listas de la publicación: solo en el detalle. */
const publicDetailSelect = {
  ...publicJobSelect,
  responsibilities: true,
  requirements: true,
  benefits: true,
} as const;

export interface PublicLogo {
  bytes: Uint8Array;
  contentType: LogoMimeType;
  version: string;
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
    private readonly guestLinks: GuestApplicationLinkService,
    private readonly metrics: CareersMetricsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /**
   * Empresa pública con su marca (perfil y fase B); solo columnas pensadas para publicar. El color
   * sale como tokens AA ya derivados, nunca el valor guardado tal cual.
   */
  private async publicOrganization(
    tx: Tx,
    org: { id: string; name: string; slug: string },
  ): Promise<PublicOrganization> {
    const profile = await tx.careersProfile.findUnique({ where: { organizationId: org.id } });
    return { name: org.name, slug: org.slug, ...profileOf(profile), ...publicBrandOf(profile) };
  }

  async page(slug: string): Promise<PublicCareersPage> {
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) throw pageNotFound();
    return this.db.asOrg(org.id, async (tx) => {
      const jobs = await tx.job.findMany({
        where: PUBLIC_WHERE,
        select: publicListSelect,
        orderBy: { updatedAt: 'desc' },
        take: CAREERS_PAGE_JOBS_MAX,
      });
      // Solo se cuenta si la lista llegó al tope: así la página dice cuántas hay en total.
      const totalJobs =
        jobs.length < CAREERS_PAGE_JOBS_MAX
          ? jobs.length
          : await tx.job.count({ where: PUBLIC_WHERE });
      return {
        organization: await this.publicOrganization(tx, org),
        jobs: jobs.map(toSummary),
        totalJobs,
        benefitsSummary: summarizeBenefits(jobs),
      };
    });
  }

  /**
   * Logo público: bytes ya validados y limpios al subirlos, con su tipo guardado (lista blanca).
   * Empresa no pública o sin logo: null (el controlador responde 404).
   */
  async logo(slug: string): Promise<PublicLogo | null> {
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) return null;
    const profile = await this.db.asOrg(org.id, (tx) =>
      tx.careersProfile.findUnique({
        where: { organizationId: org.id },
        select: { logoKey: true, logoContentType: true, logoVersion: true },
      }),
    );
    if (profile?.logoKey == null || profile.logoVersion === null) return null;
    const type = logoMimeTypeSchema.safeParse(profile.logoContentType);
    if (!type.success) return null;
    const bytes = await this.storage.get(profile.logoKey).catch(() => null);
    if (bytes === null) return null;
    return { bytes, contentType: type.data, version: profile.logoVersion };
  }

  /** Hoja del sitemap: solo lo que ya es público (ver DbService.careersSitemap). */
  async sitemap(page: number): Promise<CareersSitemapPage> {
    const { total, rows } = await this.db.careersSitemap(page, CAREERS_SITEMAP_PAGE_SIZE);
    return {
      page,
      pageCount: Math.ceil(total / CAREERS_SITEMAP_PAGE_SIZE),
      orgs: rows
        .filter((row) => row.firstOfOrg)
        .map((row) => ({ slug: row.slug, lastModified: row.orgLastModified.toISOString() })),
      jobs: rows.map((row) => ({
        slug: row.slug,
        jobId: row.jobId,
        lastModified: row.jobUpdatedAt.toISOString(),
      })),
    };
  }

  async job(slug: string, jobId: string): Promise<PublicJobDetail> {
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) throw pageNotFound();
    const found = await this.db.asOrg(org.id, async (tx) => {
      const row = await tx.job.findFirst({
        where: { id: jobId, ...PUBLIC_WHERE },
        select: publicDetailSelect,
      });
      return row === null ? null : { row, organization: await this.publicOrganization(tx, org) };
    });
    if (found === null) throw pageNotFound();
    const { row, organization } = found;
    return {
      organization,
      job: {
        ...toPublicBase(row),
        description: row.description,
        process: row.evaluationMode,
        responsibilities: row.responsibilities,
        requirements: row.requirements,
        benefits: row.benefits,
      },
      consentVersion: CAREERS_CONSENT_VERSION,
    };
  }

  /**
   * Beacon de métricas. Nunca falla hacia afuera (el controlador responde 204 siempre): con DNT,
   * GPC, prefetch o pinta de bot no se cuenta; tampoco para una empresa no pública ni para una
   * vacante que no esté publicada Y abierta en ESA empresa.
   */
  async recordEvent(
    slug: string,
    event: CareersEvent,
    signals: BeaconSignals,
    ip: string,
  ): Promise<void> {
    if (!shouldCount(signals)) return;
    const org = await this.db.careersOrgBySlug(slug);
    if (org === null) return;
    let isPublicJob = false;
    if (event.jobId !== undefined) {
      const jobId = event.jobId;
      const job = await this.db.asOrg(org.id, (tx) =>
        tx.job.findFirst({ where: { id: jobId, ...PUBLIC_WHERE }, select: { id: true } }),
      );
      isPublicJob = job !== null;
      if (!isPublicJob) return;
    }
    // Deduplicación en el servidor: el mismo origen (IPv6 por /64) cuenta una vez el mismo evento
    // de la misma página por ventana. La clave es un hash que vence: nunca se guarda la IP.
    const once = await this.limiter.hit(
      `careersEventOnce:${hashToken(`${ipRateKey(ip)}|${org.id}|${event.jobId ?? 'org'}|${event.type}`)}`,
      CAREERS_EVENT_ONCE_RULE,
    );
    if (!once.allowed) return;
    await this.metrics.recordEvent(org.id, event, isPublicJob);
  }

  /** Turnstile del formulario (también lo usa "Aplicar con mi perfil": la cuenta no lo salta). */
  async assertCaptcha(token: string | undefined, ip: string): Promise<void> {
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
        // Pendiente vencida que la purga aún no tomó: se reemplaza por la nueva. Primero la fila
        // (condicional) y solo después su CV: si otra petición la tocó, el objeto no se borra.
        const removed = await this.db.asOrg(org.id, (tx) =>
          tx.application.deleteMany({
            where: { id: existing.id, status: 'PENDING_CONFIRMATION' },
          }),
        );
        if (removed.count !== 1) return;
        if (existing.cvKey !== null) {
          await this.storage.delete(existing.cvKey).catch(() => {
            this.logger.warn('Could not delete a replaced pending application CV');
          });
        }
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
          await notify(tx, {
            organizationId: org.id,
            type: 'APPLICATION_RECEIVED',
            entityType: 'APPLICATION',
            entityId: created.id,
            params: { candidateName: form.name, jobTitle: job.title },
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
      // Métrica: una aplicación nueva enviada (renovar el link de una pendiente no cuenta).
      await this.metrics.increment(org.id, job.id, 'submissions', now);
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
      const attached = await this.attachCandidate(tx, app, now);
      return attached === null ? null : { ...attached, email: app.email };
    });
    if (outcome === null) throw invalidLink();
    await this.metrics.increment(outcome.organizationId, outcome.jobId, 'confirmations', now);
    // Correo recién verificado por el link: si ya hay una cuenta de candidato con ese correo, la
    // aplicación aparece en su "Mis aplicaciones". Nunca rompe la confirmación.
    await this.guestLinks.linkConfirmedApplicationSafely(
      outcome.organizationId,
      outcome.applicationId,
      outcome.email,
    );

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

  /**
   * Confirma la aplicación dentro de la transacción de la empresa y crea o vincula su candidato.
   * Lo usan el link del correo y "Aplicar con mi perfil" (correo ya verificado por la cuenta).
   */
  async attachCandidate(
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
      select: {
        job: { select: { id: true, title: true } },
        organization: { select: { name: true } },
      },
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
      jobId: details.job.id,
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
    await this.deleteDataFor(found.organizationId, found.email);
  }

  /**
   * Borrado de los datos de un correo en UNA empresa (el mismo del link del correo). Lo usa también
   * "Mis aplicaciones" de la cuenta de candidato, con la empresa y el correo ya verificados.
   */
  async deleteDataFor(organizationId: string, email: string): Promise<void> {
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
