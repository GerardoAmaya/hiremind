import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiError, type AiService } from '@hiremind/ai';
import {
  CANDIDATE_HEADLINE_MAX,
  CANDIDATE_LANGUAGE_MAX,
  CANDIDATE_LANGUAGES_MAX,
  CANDIDATE_LINKS_MAX,
  CANDIDATE_LOCATION_MAX,
  CANDIDATE_NAME_MAX,
  CANDIDATE_PHONE_PATTERN,
  CANDIDATE_SUMMARY_MAX,
  SIGNED_URL_TTL_SECONDS,
  candidateLinkSchema,
  candidateProfileExtractionSchema,
  type ApiEnv,
  type ApplicationStatus,
  type CandidateAccountProfile,
  type CandidateApplication,
  type CandidateApplicationStatus,
  type CandidateCvUrl,
  type CandidateDataExport,
  type CandidateProfileExtraction,
  type CandidateProfileInput,
  type CandidateProfileProposal,
} from '@hiremind/shared';
import { AI_REQUESTS, AI_SERVICE, type AiRequestBuilders } from '../ai/ai.providers.js';
import { CareersPublicService } from '../careers/careers-public.service.js';
import { ApiError, badRequest, notFound } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { candidateAccountCvKey, StorageService } from '../storage/storage.service.js';

/** Tarea de IA de la importación (cuenta en AiCall sin empresa, con correlationId de la cuenta). */
export const CANDIDATE_IMPORT_TASK = 'candidate_profile_import';
export const importCorrelationId = (accountId: string) => `candidate-account:${accountId}`;

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

const importLimitReached = () =>
  new ApiError(429, 'quota_exceeded', 'Daily import limit reached, try again tomorrow');

const profileSelect = {
  id: true,
  email: true,
  name: true,
  phone: true,
  location: true,
  headline: true,
  summary: true,
  links: true,
  languages: true,
  locale: true,
  cvKey: true,
  cvSizeBytes: true,
  cvUploadedAt: true,
  googleSubject: true,
  hasEmailSignIn: true,
  consentVersion: true,
  createdAt: true,
  updatedAt: true,
} as const;

interface ProfileRow {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  location: string | null;
  headline: string | null;
  summary: string | null;
  links: string[];
  languages: string[];
  locale: CandidateAccountProfile['locale'];
  cvKey: string | null;
  cvSizeBytes: number | null;
  cvUploadedAt: Date | null;
  googleSubject: string | null;
  hasEmailSignIn: boolean;
  consentVersion: string;
  createdAt: Date;
  updatedAt: Date;
}

function toProfile(row: ProfileRow): CandidateAccountProfile {
  const methods: CandidateAccountProfile['signInMethods'] = [];
  if (row.googleSubject !== null) methods.push('google');
  if (row.hasEmailSignIn) methods.push('email');
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone,
    location: row.location,
    headline: row.headline,
    summary: row.summary,
    links: row.links,
    languages: row.languages,
    locale: row.locale,
    cv:
      row.cvKey !== null && row.cvSizeBytes !== null
        ? {
            sizeBytes: row.cvSizeBytes,
            uploadedAt: (row.cvUploadedAt ?? row.updatedAt).toISOString(),
          }
        : null,
    signInMethods: methods,
    consentVersion: row.consentVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Lo único que el candidato ve de su aplicación: el avance (nunca notas, puntajes ni motivos). */
export function candidateStatus(status: ApplicationStatus): CandidateApplicationStatus {
  switch (status) {
    case 'PENDING_CONFIRMATION':
    case 'NEW':
      return 'SUBMITTED';
    case 'REVIEWED':
      return 'IN_REVIEW';
    case 'INVITED':
      return 'INVITED';
    case 'REJECTED':
      return 'NOT_SELECTED';
  }
}

export const candidateApplicationSelect = {
  id: true,
  status: true,
  jobId: true,
  createdAt: true,
  jobTitleSnapshot: true,
  organizationNameSnapshot: true,
  organizationSlugSnapshot: true,
} as const;

export function toCandidateApplication(row: {
  id: string;
  status: ApplicationStatus;
  jobId: string;
  createdAt: Date;
  jobTitleSnapshot: string | null;
  organizationNameSnapshot: string | null;
  organizationSlugSnapshot: string | null;
}): CandidateApplication {
  return {
    id: row.id,
    status: candidateStatus(row.status),
    jobId: row.jobId,
    jobTitle: row.jobTitleSnapshot ?? '',
    organizationName: row.organizationNameSnapshot ?? '',
    organizationSlug: row.organizationSlugSnapshot,
    submittedAt: row.createdAt.toISOString(),
  };
}

// eslint-disable-next-line no-control-regex -- se quitan justo los caracteres de control.
const LINE_CONTROL = /[\u0000-\u001F\u007F]/g;
// eslint-disable-next-line no-control-regex -- se quitan justo los caracteres de control.
const TEXT_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function line(value: string, max: number): string | null {
  const clean = value.replace(LINE_CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return clean.length > 0 ? clean : null;
}

/**
 * Recorta la salida de la IA (ya validada con Zod) a los topes del perfil: lo que no cumple el
 * formato se descarta (links no http(s), teléfonos raros). Nunca se visita ningún link.
 */
export function sanitizeProposal(
  raw: CandidateProfileExtraction,
  promptRef: string,
): CandidateProfileProposal {
  const phone = line(raw.phone, 32);
  const summary = raw.summary.replace(TEXT_CONTROL, ' ').trim().slice(0, CANDIDATE_SUMMARY_MAX);
  const links: string[] = [];
  for (const candidate of raw.links) {
    const parsed = candidateLinkSchema.safeParse(candidate.trim());
    if (parsed.success && !links.includes(parsed.data)) links.push(parsed.data);
    if (links.length >= CANDIDATE_LINKS_MAX) break;
  }
  const languages: string[] = [];
  for (const language of raw.languages) {
    const value = line(language, CANDIDATE_LANGUAGE_MAX);
    if (value === null) continue;
    if (languages.some((l) => l.toLowerCase() === value.toLowerCase())) continue;
    languages.push(value);
    if (languages.length >= CANDIDATE_LANGUAGES_MAX) break;
  }
  const name = line(raw.name, CANDIDATE_NAME_MAX);
  return {
    name: name !== null && name.length >= 2 ? name : null,
    headline: line(raw.headline, CANDIDATE_HEADLINE_MAX),
    summary: summary.length > 0 ? summary : null,
    location: line(raw.location, CANDIDATE_LOCATION_MAX),
    phone: phone !== null && CANDIDATE_PHONE_PATTERN.test(phone) ? phone : null,
    links,
    languages,
    promptRef,
  };
}

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * "Mi perfil", CV, importación con IA, "Mis aplicaciones" y privacidad de la cuenta de candidato.
 * Toda consulta corre en DbService.candidateAccount (RLS: solo las filas de la cuenta).
 */
@Injectable()
export class CandidateAccountService {
  private readonly logger = new Logger('CandidateAccount');

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly careers: CareersPublicService,
    @Inject(AI_SERVICE) private readonly ai: AiService,
    @Inject(AI_REQUESTS) private readonly requests: AiRequestBuilders,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private async row(tx: Tx, accountId: string): Promise<ProfileRow> {
    const row = await tx.candidateAccount.findUnique({
      where: { id: accountId },
      select: profileSelect,
    });
    if (row === null) throw notFound();
    return row;
  }

  profile(accountId: string): Promise<CandidateAccountProfile> {
    return this.db.candidateAccount(accountId, async (tx) =>
      toProfile(await this.row(tx, accountId)),
    );
  }

  updateProfile(accountId: string, input: CandidateProfileInput): Promise<CandidateAccountProfile> {
    return this.db.candidateAccount(accountId, async (tx) => {
      const row = await tx.candidateAccount.update({
        where: { id: accountId },
        data: {
          name: input.name,
          phone: input.phone,
          location: input.location,
          headline: input.headline,
          summary: input.summary,
          links: input.links,
          languages: input.languages,
          locale: input.locale,
        },
        select: profileSelect,
      });
      return toProfile(row);
    });
  }

  /** Reemplaza el CV (PDF ya validado por tipo, firma y tamaño). El anterior se borra de R2. */
  async replaceCv(accountId: string, bytes: Uint8Array): Promise<CandidateAccountProfile> {
    const key = candidateAccountCvKey(accountId);
    await this.storage.put({
      key,
      body: bytes,
      contentType: 'application/pdf',
      contentDisposition: 'inline; filename="cv.pdf"',
    });
    try {
      const { profile, previous } = await this.db.candidateAccount(accountId, async (tx) => {
        const current = await this.row(tx, accountId);
        const row = await tx.candidateAccount.update({
          where: { id: accountId },
          data: { cvKey: key, cvSizeBytes: bytes.byteLength, cvUploadedAt: new Date() },
          select: profileSelect,
        });
        return { profile: toProfile(row), previous: current.cvKey };
      });
      if (previous !== null) {
        await this.storage.delete(previous).catch(() => {
          this.logger.warn('Could not delete a replaced candidate CV');
        });
      }
      return profile;
    } catch (error) {
      await this.storage.delete(key).catch(() => {
        this.logger.warn('Could not delete an orphan candidate CV');
      });
      throw error;
    }
  }

  /** URL firmada corta del CV propio (la llave nunca sale del servidor). */
  async cvUrl(accountId: string): Promise<CandidateCvUrl> {
    const key = await this.db.candidateAccount(accountId, async (tx) => {
      const row = await tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { cvKey: true },
      });
      return row?.cvKey ?? null;
    });
    if (key === null) throw notFound();
    const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000);
    const url = await this.storage.signedGetUrl(key, SIGNED_URL_TTL_SECONDS);
    return { url, expiresAt: expiresAt.toISOString() };
  }

  /**
   * "Importar desde CV": propone campos con IA y NO guarda nada (ni el PDF). Antes de gastar IA:
   * tope global diario y tope por cuenta, contados en AiCall (intentos fallidos incluidos). El límite
   * por IP lo aplica el guard. La salida se valida con Zod; inválida o caída = 503 controlado.
   */
  async importFromCv(
    accountId: string,
    pdf: Uint8Array,
    now = new Date(),
  ): Promise<CandidateProfileProposal> {
    const perDay = this.env.CANDIDATE_AI_IMPORTS_PER_DAY;
    const perAccount = this.env.CANDIDATE_AI_IMPORTS_PER_ACCOUNT_PER_DAY;
    if (perDay <= 0 || perAccount <= 0) throw importLimitReached();
    const correlationId = importCorrelationId(accountId);
    const usage = await this.db.candidateImportCalls(
      startOfUtcDay(now),
      CANDIDATE_IMPORT_TASK,
      correlationId,
    );
    if (usage.total >= perDay || usage.account >= perAccount) throw importLimitReached();

    const request = this.requests.candidateProfileImport({ pdf });
    let result: unknown;
    try {
      result = await this.ai.run(request, { organizationId: null, correlationId });
    } catch (error) {
      this.logger.warn(`Candidate profile import failed (${errorName(error)})`);
      if (error instanceof AiError) {
        throw new ApiError(503, 'ai_unavailable', 'AI is temporarily unavailable, try again later');
      }
      throw error;
    }
    const parsed = candidateProfileExtractionSchema.safeParse(result);
    if (!parsed.success) {
      throw new ApiError(503, 'ai_unavailable', 'AI is temporarily unavailable, try again later');
    }
    return sanitizeProposal(parsed.data, request.promptRef);
  }

  applications(accountId: string): Promise<CandidateApplication[]> {
    return this.db.candidateAccount(accountId, async (tx) => {
      const rows = await tx.application.findMany({
        where: { candidateAccountId: accountId },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: candidateApplicationSelect,
      });
      return rows.map(toCandidateApplication);
    });
  }

  /**
   * Borra los datos de la persona en la empresa de UNA de sus aplicaciones, con el mismo mecanismo
   * que el link del correo (aplicaciones, CV, perfil y purga de entrevistas). Anti-BOLA: la
   * aplicación se busca con RLS de la cuenta; una ajena es el mismo 404 que una inexistente.
   */
  async deleteDataAt(accountId: string, applicationId: string): Promise<void> {
    const found = await this.db.candidateAccount(accountId, (tx) =>
      tx.application.findFirst({
        where: { id: applicationId, candidateAccountId: accountId },
        select: { organizationId: true, email: true },
      }),
    );
    if (found === null) throw notFound();
    await this.careers.deleteDataFor(found.organizationId, found.email);
  }

  async exportData(accountId: string, now = new Date()): Promise<CandidateDataExport> {
    const [profile, applications] = await Promise.all([
      this.profile(accountId),
      this.applications(accountId),
    ]);
    return {
      exportedAt: now.toISOString(),
      format: 'hiremind-candidate-export@1',
      profile,
      applications,
    };
  }

  /**
   * Borra la cuenta: perfil, CV propio, sesiones, links mágicos y aplicaciones aún pendientes de
   * confirmar (con su CV). Las aplicaciones ya enviadas siguen en cada empresa bajo sus reglas de
   * borrado y retención (la persona conserva el link de borrado del correo de cada una).
   */
  async deleteAccount(accountId: string, confirmEmail: string): Promise<void> {
    const plan = await this.db.candidateAccount(accountId, async (tx) => {
      const account = await tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { email: true, cvKey: true },
      });
      if (account === null) throw notFound();
      const pending = await tx.application.findMany({
        where: { candidateAccountId: accountId, status: 'PENDING_CONFIRMATION' },
        select: { id: true, organizationId: true, cvKey: true },
      });
      return { account, pending };
    });
    if (plan.account.email !== confirmEmail)
      throw badRequest('The confirmation email does not match');

    for (const app of plan.pending) {
      await this.db.asOrg(app.organizationId, (tx) =>
        tx.application.deleteMany({ where: { id: app.id, status: 'PENDING_CONFIRMATION' } }),
      );
      if (app.cvKey !== null) {
        await this.storage.delete(app.cvKey).catch(() => {
          this.logger.warn('Could not delete a pending application CV');
        });
      }
    }
    // Primero el archivo (si R2 falla, la cuenta sigue y la persona puede reintentar).
    if (plan.account.cvKey !== null) await this.storage.delete(plan.account.cvKey);
    await this.db.candidateAuthFlow(async (tx, ctx) => {
      await ctx.set({ candidateLookupEmail: plan.account.email });
      await tx.candidateMagicLink.deleteMany({ where: { email: plan.account.email } });
      await ctx.set({ candidateLookupEmail: undefined, candidateAccountId: accountId });
      // Cascada: refresh tokens. Application.candidateAccountId queda NULL (FK SET NULL).
      await tx.candidateAccount.delete({ where: { id: accountId } });
    });
  }
}
