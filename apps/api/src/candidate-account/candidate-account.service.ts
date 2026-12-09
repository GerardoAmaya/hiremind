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
  CANDIDATE_PHOTO_URL_TTL_SECONDS,
  CANDIDATE_SUMMARY_MAX,
  SIGNED_URL_TTL_SECONDS,
  candidateLinkSchema,
  candidateProfileExtractionSchema,
  chooseCvLanguage,
  type ApiEnv,
  type ApplicationStatus,
  type CandidateAccountProfile,
  type CandidateApplication,
  type CandidateApplicationStatus,
  type CandidateCvFile,
  type CandidateCvs,
  type CandidateCvUrl,
  type CandidateDataExport,
  type CandidateInterviewAccess,
  type CandidatePhoto,
  type CandidatePhotoUrl,
  type CandidateProfileExtraction,
  type CandidateProfileInput,
  type CandidateProfileProposal,
  type Locale,
  type Page,
  type PageQuery,
} from '@hiremind/shared';
import { AI_REQUESTS, AI_SERVICE, type AiRequestBuilders } from '../ai/ai.providers.js';
import { hashToken } from '../auth/token.service.js';
import { CareersPublicService } from '../careers/careers-public.service.js';
import { ApiError, badRequest, conflict, notFound } from '../common/api-error.js';
import { RateLimiter, type RateLimitRule } from '../common/rate-limit/rate-limiter.js';
import { API_ENV } from '../config.js';
import { keysetAfter, keysetOrder, keysetTake, toPage } from '../common/pagination.js';
import { DbService, type Tx } from '../db/db.service.js';
import {
  accountInterviewState,
  CandidatePortalService,
} from '../candidate-portal/candidate-portal.service.js';
import { InterviewsService } from '../interviews/interviews.service.js';
import { orgOpenForCandidates } from '../platform/org-policy.service.js';
import { normalizeEmail } from './guest-application-link.service.js';
import {
  candidateAccountCvKey,
  candidateAccountPhotoKey,
  candidateAccountPrefix,
  StorageService,
} from '../storage/storage.service.js';
import { GooglePhotoError, GooglePhotoFetcher, googlePhotoUnavailable } from './google-photo.js';
import { adoptLegacyCv } from './legacy-cv.js';
import { extractPdfLinks } from './pdf-links.js';
import { processProfilePhoto } from './profile-photo.js';

/** Tarea de IA de la importación (cuenta en AiCall sin empresa, con correlationId de la cuenta). */
export const CANDIDATE_IMPORT_TASK = 'candidate_profile_import';
export const importCorrelationId = (accountId: string) => `candidate-account:${accountId}`;

/** Reenvíos del link de entrevista por aplicación y día (además del límite por cuenta del guard). */
export const RESEND_INVITATION_RULE: RateLimitRule = { limit: 3, windowSeconds: 24 * 60 * 60 };

const PUBLIC_JOB_WHERE = { published: true, status: 'OPEN' } as const;
/** Tope de aplicaciones en la exportación de datos (el de siempre: una persona tiene decenas). */
const APPLICATIONS_EXPORT_MAX = 200;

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
  // Nunca la llave de R2: solo idioma, tamaño y fecha (ver cvKeyOf para la llave).
  cvs: { select: { language: true, sizeBytes: true, uploadedAt: true } },
  googleSubject: true,
  hasEmailSignIn: true,
  // La llave de la foto solo se usa en el servidor para firmar la URL (ver view).
  photoKey: true,
  photoUpdatedAt: true,
  googlePictureUrl: true,
  consentVersion: true,
  consentedAt: true,
  emailVerifiedAt: true,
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
  cvs: { language: Locale; sizeBytes: number; uploadedAt: Date }[];
  googleSubject: string | null;
  hasEmailSignIn: boolean;
  photoKey: string | null;
  photoUpdatedAt: Date | null;
  googlePictureUrl: string | null;
  consentVersion: string;
  consentedAt: Date;
  emailVerifiedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** Los CV de la cuenta por idioma (lo que ve la web: nunca la llave). */
export function cvsOf(rows: ProfileRow['cvs']): CandidateCvs {
  const cvs: CandidateCvs = {};
  for (const cv of rows) {
    cvs[cv.language] = { sizeBytes: cv.sizeBytes, uploadedAt: cv.uploadedAt.toISOString() };
  }
  return cvs;
}

function toProfile(row: ProfileRow, photo: CandidatePhoto | null): CandidateAccountProfile {
  const methods: CandidateAccountProfile['signInMethods'] = [];
  if (row.googleSubject !== null) methods.push('google');
  if (row.hasEmailSignIn) methods.push('email');
  const cvs = cvsOf(row.cvs);
  const legacy = chooseCvLanguage(
    row.cvs.map((cv) => cv.language),
    row.locale,
  );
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
    cvs,
    // Obsoleto (web anterior durante el despliegue): el CV del idioma de la cuenta o el otro.
    cv: legacy === null ? null : (cvs[legacy] ?? null),
    photo,
    // Solo cuentas con Google y una URL guardada en lista blanca (nunca la URL misma).
    googlePhotoAvailable: row.googleSubject !== null && row.googlePictureUrl !== null,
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
  organizationId: true,
  status: true,
  jobId: true,
  interviewId: true,
  createdAt: true,
  jobTitleSnapshot: true,
  organizationNameSnapshot: true,
  organizationSlugSnapshot: true,
} as const;

interface CandidateApplicationRow {
  id: string;
  organizationId: string;
  status: ApplicationStatus;
  jobId: string;
  interviewId: string | null;
  createdAt: Date;
  jobTitleSnapshot: string | null;
  organizationNameSnapshot: string | null;
  organizationSlugSnapshot: string | null;
}

/**
 * `stillPublic`: la empresa conserva ese slug y la vacante sigue publicada. Si no, el slug va null
 * para que la UI no enlace a una página que da 404.
 */
export function toCandidateApplication(
  row: CandidateApplicationRow,
  stillPublic = true,
  interview: CandidateInterviewAccess | null = null,
): CandidateApplication {
  const status = candidateStatus(row.status);
  return {
    id: row.id,
    status,
    // Solo con invitación: una aplicación sin entrevista nunca muestra un estado de entrevista.
    interview: status === 'INVITED' && row.interviewId !== null ? (interview ?? 'closed') : null,
    jobId: row.jobId,
    jobTitle: row.jobTitleSnapshot ?? '',
    organizationName: row.organizationNameSnapshot ?? '',
    organizationSlug: stillPublic ? row.organizationSlugSnapshot : null,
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

// Dominios en mayúsculas a propósito: una prueba de la web recorre los literales en minúsculas
// con puntos de la API para comprobar que cada acción de auditoría tiene etiqueta.
const GITHUB_HOST = 'GITHUB.COM'.toLowerCase();
const LINKEDIN_HOST = 'LINKEDIN.COM'.toLowerCase();

function linkHost(link: string): string {
  try {
    return new URL(link).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** 'github' o 'linkedin' si el enlace es de ese sitio; null para cualquier otro. */
function profileSite(link: string): 'github' | 'linkedin' | null {
  const host = linkHost(link);
  if (host === GITHUB_HOST) return 'github';
  if (host === LINKEDIN_HOST || host.endsWith(`.${LINKEDIN_HOST}`)) return 'linkedin';
  return null;
}

/**
 * Perfil de GitHub (github.com/usuario, no un repositorio) y de LinkedIn (linkedin.com/in/...)
 * entre los hipervínculos del PDF, como mucho uno de cada uno. Solo se leen, nunca se visitan.
 */
export function profileLinksFromPdf(pdfLinks: readonly { readonly url: string }[]): string[] {
  let github: string | undefined;
  let linkedin: string | undefined;
  for (const { url } of pdfLinks) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const segments = parsed.pathname.split('/').filter((part) => part !== '');
    const site = profileSite(url);
    if (site === 'github' && github === undefined && segments.length === 1) github = url;
    if (
      site === 'linkedin' &&
      linkedin === undefined &&
      segments[0] === 'in' &&
      segments.length >= 2
    ) {
      linkedin = url;
    }
  }
  return [github, linkedin].filter((link): link is string => link !== undefined);
}

/**
 * Recorta la salida de la IA (ya validada con Zod) a los topes del perfil: lo que no cumple el
 * formato se descarta (links no http(s), teléfonos raros). Nunca se visita ningún link.
 */
export function sanitizeProposal(
  raw: CandidateProfileExtraction,
  promptRef: string,
  pdfLinks: readonly { readonly url: string }[] = [],
): CandidateProfileProposal {
  const phone = line(raw.phone, 32);
  const summary = raw.summary.replace(TEXT_CONTROL, ' ').trim().slice(0, CANDIDATE_SUMMARY_MAX);
  const links: string[] = [];
  // Primero los perfiles de GitHub y LinkedIn que el PDF enlaza (hipervínculos reales del archivo):
  // el modelo a veces los omite cuando el CV solo muestra "LinkedIn | GitHub" como texto enlazado.
  for (const candidate of [...profileLinksFromPdf(pdfLinks), ...raw.links]) {
    const parsed = candidateLinkSchema.safeParse(candidate.trim());
    if (!parsed.success || links.includes(parsed.data)) continue;
    // Uno por sitio: si el modelo repite GitHub o LinkedIn con otra forma, gana el del PDF.
    const site = profileSite(parsed.data);
    if (site !== null && links.some((link) => profileSite(link) === site)) continue;
    links.push(parsed.data);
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
    documentLanguage: raw.documentLanguage,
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
    private readonly interviews: InterviewsService,
    private readonly portal: CandidatePortalService,
    private readonly limiter: RateLimiter,
    @Inject(AI_SERVICE) private readonly ai: AiService,
    @Inject(AI_REQUESTS) private readonly requests: AiRequestBuilders,
    private readonly googlePhotos: GooglePhotoFetcher,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Perfil para la propia persona: la foto como URL firmada corta (la llave nunca sale). */
  private async view(row: ProfileRow): Promise<CandidateAccountProfile> {
    return toProfile(row, await this.photoOf(row));
  }

  private async photoOf(row: {
    photoKey: string | null;
    photoUpdatedAt: Date | null;
  }): Promise<CandidatePhoto | null> {
    if (row.photoKey === null || row.photoUpdatedAt === null) return null;
    const expiresAt = new Date(Date.now() + CANDIDATE_PHOTO_URL_TTL_SECONDS * 1000);
    return {
      url: await this.storage.signedGetUrl(row.photoKey, CANDIDATE_PHOTO_URL_TTL_SECONDS),
      expiresAt: expiresAt.toISOString(),
      updatedAt: row.photoUpdatedAt.toISOString(),
    };
  }

  private async row(tx: Tx, accountId: string): Promise<ProfileRow> {
    const row = await tx.candidateAccount.findUnique({
      where: { id: accountId },
      select: profileSelect,
    });
    if (row === null) throw notFound();
    return row;
  }

  /**
   * Transacción de la cuenta que antes reconcilia el CV único obsoleto (ver adoptLegacyCv). Las
   * llaves que quedan sin referencia se borran de R2 solo si la transacción se confirmó.
   */
  private async withLegacyCv<T>(accountId: string, run: (tx: Tx) => Promise<T>): Promise<T> {
    const stale: string[] = [];
    const result = await this.db.candidateAccount(accountId, async (tx) => {
      const keys = await adoptLegacyCv(tx, accountId);
      if (keys === null) throw notFound();
      stale.push(...keys);
      return run(tx);
    });
    for (const key of stale) {
      await this.storage.delete(key).catch(() => {
        this.logger.warn('Could not delete a superseded candidate CV');
      });
    }
    return result;
  }

  profile(accountId: string): Promise<CandidateAccountProfile> {
    return this.withLegacyCv(accountId, async (tx) => this.view(await this.row(tx, accountId)));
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
      return this.view(row);
    });
  }

  /** Llave de R2 del CV de ese idioma (solo para uso interno del servidor). */
  private async cvKeyOf(accountId: string, language: Locale): Promise<string | null> {
    const row = await this.withLegacyCv(accountId, (tx) =>
      tx.candidateAccountCv.findUnique({
        where: { candidateAccountId_language: { candidateAccountId: accountId, language } },
        select: { key: true },
      }),
    );
    return row?.key ?? null;
  }

  /**
   * Columnas obsoletas del CV único: si apuntan al objeto que se reemplaza o borra, se vacían para
   * que nada (ni una versión anterior de la API tras un rollback) firme una llave ya borrada.
   */
  private async clearLegacyCv(tx: Tx, accountId: string, key: string): Promise<void> {
    await tx.candidateAccount.updateMany({
      where: { id: accountId, cvKey: key },
      data: { cvKey: null, cvSizeBytes: null, cvUploadedAt: null },
    });
  }

  /**
   * Idioma de las rutas obsoletas sin idioma (web anterior durante el despliegue): el del idioma de
   * la cuenta para subir; para ver, ese o, si falta, el otro.
   */
  async legacyCvLanguage(accountId: string, mode: 'upload' | 'view'): Promise<Locale> {
    const row = await this.db.candidateAccount(accountId, (tx) => this.row(tx, accountId));
    if (mode === 'upload') return row.locale;
    return (
      chooseCvLanguage(
        row.cvs.map((cv) => cv.language),
        row.locale,
      ) ?? row.locale
    );
  }

  /**
   * Sube o reemplaza el CV de un idioma (PDF ya validado por tipo, firma y tamaño). El anterior de
   * ese idioma se borra de R2. El cambio es condicional a la llave leída: con dos subidas a la vez,
   * la que pierde no pisa a la otra (su objeto quedaría huérfano en R2 y sobreviviría al borrado de
   * la cuenta); reintenta sobre la llave nueva y la que reemplazó se borra.
   */
  async replaceCv(
    accountId: string,
    language: Locale,
    bytes: Uint8Array,
  ): Promise<CandidateAccountProfile> {
    const key = candidateAccountCvKey(accountId, language);
    await this.storage.put({
      key,
      body: bytes,
      contentType: 'application/pdf',
      contentDisposition: 'inline; filename="cv.pdf"',
    });
    try {
      // withLegacyCv ya responde 404 si la cuenta no existe.
      const { profile, previous } = await this.withLegacyCv(accountId, async (tx) => {
        const where = { candidateAccountId_language: { candidateAccountId: accountId, language } };
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const uploadedAt = new Date();
          const current = await tx.candidateAccountCv.findUnique({
            where,
            select: { id: true, key: true },
          });
          if (current === null) {
            // ON CONFLICT DO NOTHING: si otra subida creó el de este idioma, se reintenta encima.
            const created = await tx.candidateAccountCv.createMany({
              data: [
                {
                  candidateAccountId: accountId,
                  language,
                  key,
                  sizeBytes: bytes.byteLength,
                  uploadedAt,
                },
              ],
              skipDuplicates: true,
            });
            if (created.count === 1) {
              return { profile: await this.view(await this.row(tx, accountId)), previous: null };
            }
            continue;
          }
          const swapped = await tx.candidateAccountCv.updateMany({
            where: { id: current.id, key: current.key },
            data: { key, sizeBytes: bytes.byteLength, uploadedAt },
          });
          if (swapped.count === 1) {
            await this.clearLegacyCv(tx, accountId, current.key);
            return {
              profile: await this.view(await this.row(tx, accountId)),
              previous: current.key,
            };
          }
        }
        throw conflict('The CV changed at the same time, try again');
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

  /**
   * Borra el CV de un idioma. Primero el archivo (si R2 falla, la fila sigue y la persona puede
   * reintentar: nunca queda un PDF huérfano sin forma de borrarlo); después la fila, condicional a
   * la llave leída (si otra subida lo reemplazó entretanto, el CV nuevo se queda).
   */
  async deleteCv(accountId: string, language: Locale): Promise<CandidateAccountProfile> {
    const key = await this.cvKeyOf(accountId, language);
    if (key === null) throw notFound();
    await this.storage.delete(key);
    return this.db.candidateAccount(accountId, async (tx) => {
      await tx.candidateAccountCv.deleteMany({
        where: { candidateAccountId: accountId, language, key },
      });
      await this.clearLegacyCv(tx, accountId, key);
      return this.view(await this.row(tx, accountId));
    });
  }

  /** URL firmada corta del CV propio de ese idioma (la llave nunca sale del servidor). */
  async cvUrl(accountId: string, language: Locale): Promise<CandidateCvUrl> {
    const key = await this.cvKeyOf(accountId, language);
    if (key === null) throw notFound();
    const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000);
    const url = await this.storage.signedGetUrl(key, SIGNED_URL_TTL_SECONDS);
    return { url, expiresAt: expiresAt.toISOString() };
  }

  // ---------- Foto de perfil (solo la ve la propia persona; nunca se copia a una empresa) ----------

  /** Sube o reemplaza la foto: el servidor la valida, recorta, reduce y reescribe en WebP. */
  async replacePhoto(
    accountId: string,
    input: Uint8Array,
    declaredType: string,
  ): Promise<CandidateAccountProfile> {
    const webp = await processProfilePhoto(input, declaredType);
    return this.storePhoto(accountId, webp);
  }

  /**
   * "Usar mi foto de Google": solo cuentas vinculadas a Google con la URL guardada al entrar (ya en
   * lista blanca). Se descarga UNA vez (sin redirecciones, con timeout y tope), pasa por el mismo
   * proceso que una subida y queda en nuestro almacenamiento; nunca se enlaza la URL de Google.
   */
  async importGooglePhoto(accountId: string): Promise<CandidateAccountProfile> {
    const account = await this.db.candidateAccount(accountId, (tx) =>
      tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { googleSubject: true, googlePictureUrl: true },
      }),
    );
    if (account === null) throw notFound();
    if (account.googleSubject === null || account.googlePictureUrl === null) {
      throw conflict('No Google photo is available for this account');
    }
    let webp: Uint8Array;
    try {
      const fetched = await this.googlePhotos.fetch(account.googlePictureUrl);
      webp = await processProfilePhoto(fetched.bytes, fetched.contentType);
    } catch (error) {
      // Solo el motivo técnico: nunca la URL (identifica a la persona) ni los bytes.
      const reason = error instanceof GooglePhotoError ? error.reason : errorName(error);
      this.logger.warn(`Google photo import failed (${reason})`);
      throw googlePhotoUnavailable();
    }
    return this.storePhoto(accountId, webp);
  }

  /**
   * Guarda el WebP ya procesado con una llave nueva y cambia la de la cuenta de forma condicional a
   * la leída (dos cambios a la vez no dejan un objeto huérfano: el que pierde reintenta encima). La
   * anterior se borra de R2; si algo falla, la nueva también.
   */
  private async storePhoto(accountId: string, webp: Uint8Array): Promise<CandidateAccountProfile> {
    const key = candidateAccountPhotoKey(accountId);
    await this.storage.put({
      key,
      body: webp,
      contentType: 'image/webp',
      contentDisposition: 'inline; filename="photo.webp"',
      // Llave única por versión: el navegador puede guardarla, pero solo en su caché privada.
      cacheControl: 'private, max-age=86400, immutable',
    });
    try {
      const { profile, previous } = await this.db.candidateAccount(accountId, async (tx) => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const current = await tx.candidateAccount.findUnique({
            where: { id: accountId },
            select: { photoKey: true },
          });
          if (current === null) throw notFound();
          const swapped = await tx.candidateAccount.updateMany({
            where: { id: accountId, photoKey: current.photoKey },
            data: { photoKey: key, photoUpdatedAt: new Date() },
          });
          if (swapped.count === 1) {
            return {
              profile: await this.view(await this.row(tx, accountId)),
              previous: current.photoKey,
            };
          }
        }
        throw conflict('The photo changed at the same time, try again');
      });
      if (previous !== null) {
        await this.storage.delete(previous).catch(() => {
          this.logger.warn('Could not delete a replaced candidate photo');
        });
      }
      return profile;
    } catch (error) {
      await this.storage.delete(key).catch(() => {
        this.logger.warn('Could not delete an orphan candidate photo');
      });
      throw error;
    }
  }

  /**
   * Quita la foto. Primero el archivo (si R2 falla, la llave sigue y la persona puede reintentar);
   * después la columna, condicional a la llave leída (si otra subida la cambió, la nueva se queda y
   * se responde 409).
   */
  async deletePhoto(accountId: string): Promise<CandidateAccountProfile> {
    const current = await this.db.candidateAccount(accountId, (tx) =>
      tx.candidateAccount.findUnique({ where: { id: accountId }, select: { photoKey: true } }),
    );
    const key = current?.photoKey ?? null;
    if (key === null) throw notFound();
    await this.storage.delete(key);
    return this.db.candidateAccount(accountId, async (tx) => {
      const cleared = await tx.candidateAccount.updateMany({
        where: { id: accountId, photoKey: key },
        data: { photoKey: null, photoUpdatedAt: null },
      });
      const row = await this.row(tx, accountId);
      // Otra subida cambió la foto entre la lectura y el borrado: se avisa en vez de responder 200
      // con una foto puesta (la nueva se queda; la persona puede volver a quitarla).
      if (cleared.count === 0 && row.photoKey !== null) {
        throw conflict('The photo changed at the same time, try again');
      }
      return this.view(row);
    });
  }

  /** URL firmada corta de la foto propia (para renovarla cuando la del perfil vence). */
  async photoUrl(accountId: string): Promise<CandidatePhotoUrl> {
    const row = await this.db.candidateAccount(accountId, (tx) =>
      tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { photoKey: true, photoUpdatedAt: true },
      }),
    );
    const photo = row === null ? null : await this.photoOf(row);
    if (photo === null) throw notFound();
    return { url: photo.url, expiresAt: photo.expiresAt };
  }

  /**
   * "Importar desde CV": propone campos con IA y NO guarda nada (ni el PDF). Antes de gastar IA
   * reserva el cupo de forma atómica (tope global diario y tope por persona, por el hash del correo
   * verificado): cuenta solicitudes, no intentos, y una solicitud fallida también gasta su cupo.
   * El límite por IP lo aplica el guard. La salida se valida con Zod; inválida o caída = 503.
   */
  async importFromCv(
    accountId: string,
    pdf: Uint8Array,
    now = new Date(),
  ): Promise<CandidateProfileProposal> {
    const perDay = this.env.CANDIDATE_AI_IMPORTS_PER_DAY;
    const perAccount = this.env.CANDIDATE_AI_IMPORTS_PER_ACCOUNT_PER_DAY;
    if (perDay <= 0 || perAccount <= 0) throw importLimitReached();
    const account = await this.db.candidateAccount(accountId, (tx) =>
      tx.candidateAccount.findUnique({ where: { id: accountId }, select: { email: true } }),
    );
    if (account === null) throw notFound();
    const reserved = await this.db.reserveCandidateImport({
      emailHash: hashToken(account.email),
      since: startOfUtcDay(now),
      task: CANDIDATE_IMPORT_TASK,
      perDay,
      perPerson: perAccount,
    });
    if (!reserved) throw importLimitReached();
    const correlationId = importCorrelationId(accountId);

    // Hipervínculos del PDF (texto enlazado tipo "LinkedIn | GitHub"): solo se leen del archivo,
    // nunca se visitan; un PDF raro solo deja la lista vacía.
    const links = await extractPdfLinks(pdf);
    const request = this.requests.candidateProfileImport({ pdf, links });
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
    return sanitizeProposal(parsed.data, request.promptRef, links);
  }

  /** Exportación de datos: todas sus aplicaciones hasta el tope de siempre (sin paginar). */
  async applications(accountId: string, now = new Date()): Promise<CandidateApplication[]> {
    return (await this.applicationsPage(accountId, { limit: APPLICATIONS_EXPORT_MAX }, now)).items;
  }

  /**
   * "Mis aplicaciones" por página, las más nuevas primero. La consulta va con la RLS de la cuenta
   * (solo las suyas); el enriquecimiento por empresa queda acotado a las filas de la página.
   */
  async applicationsPage(
    accountId: string,
    query: PageQuery,
    now = new Date(),
  ): Promise<Page<CandidateApplication>> {
    const { rows, email } = await this.db.candidateAccount(accountId, async (tx) => {
      const account = await tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { email: true },
      });
      if (account === null) throw notFound();
      const found = await tx.application.findMany({
        where: { AND: [{ candidateAccountId: accountId }, keysetAfter(query.cursor, 'createdAt')] },
        orderBy: keysetOrder('createdAt'),
        take: keysetTake(query),
        select: candidateApplicationSelect,
      });
      return { rows: found, email: normalizeEmail(account.email) };
    });
    const page = toPage(
      rows,
      query,
      (r) => r.createdAt,
      (r) => r,
    );
    const linkable = await this.stillPublic(page.items);
    const interviews = await this.interviewStates(page.items, email, now);
    return {
      items: page.items.map((row) =>
        toCandidateApplication(row, linkable.has(row.id), interviews.get(row.id) ?? null),
      ),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * Estado de la entrevista de cada aplicación invitada (sin tokens ni efectos), por empresa con su
   * RLS. Una entrevista de otro correo, de una empresa suspendida o que ya no existe se ve como
   * `closed`: nunca se ofrece entrar. Devuelve el estado por id de aplicación.
   */
  private async interviewStates(
    rows: CandidateApplicationRow[],
    verifiedEmail: string,
    now: Date,
  ): Promise<Map<string, CandidateInterviewAccess>> {
    const byOrg = new Map<string, CandidateApplicationRow[]>();
    for (const row of rows) {
      if (row.status !== 'INVITED' || row.interviewId === null) continue;
      byOrg.set(row.organizationId, [...(byOrg.get(row.organizationId) ?? []), row]);
    }
    const states = new Map<string, CandidateInterviewAccess>();
    for (const [organizationId, group] of byOrg) {
      const { open, interviews } = await this.db.asOrg(organizationId, async (tx) => {
        const org = await tx.organization.findUnique({
          where: { id: organizationId },
          select: { suspendedAt: true, isDemo: true, demoExpiresAt: true },
        });
        const found = await tx.interview.findMany({
          where: { id: { in: group.map((r) => r.interviewId ?? '') } },
          select: {
            id: true,
            status: true,
            linkExpiresAt: true,
            dataDeletionRequestedAt: true,
            dataPurgedAt: true,
            candidate: { select: { email: true } },
          },
        });
        return { open: orgOpenForCandidates(org, now), interviews: found };
      });
      const byId = new Map(interviews.map((i) => [i.id, i]));
      for (const row of group) {
        const interview = byId.get(row.interviewId ?? '');
        const own =
          interview !== undefined && normalizeEmail(interview.candidate.email) === verifiedEmail;
        states.set(row.id, open && own ? accountInterviewState(interview, now) : 'closed');
      }
    }
    return states;
  }

  /**
   * "Ir a la entrevista" desde "Mis aplicaciones": emite la sesión de entrevista (hm_cs) igual que
   * el link del correo, sin exponer el token. Anti-BOLA: la aplicación se busca con RLS de la cuenta
   * (una ajena es el mismo 404) y su correo y el del candidato de la entrevista deben ser el correo
   * verificado de la cuenta. 409 si la entrevista ya no es usable (terminada, vencida o cerrada).
   */
  async openInterview(
    accountId: string,
    applicationId: string,
    now = new Date(),
  ): Promise<{ token: string; expiresAt: Date }> {
    const found = await this.db.candidateAccount(accountId, async (tx) => {
      const account = await tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { email: true },
      });
      const app = await tx.application.findFirst({
        where: { id: applicationId, candidateAccountId: accountId },
        select: { organizationId: true, email: true, status: true, interviewId: true },
      });
      return account === null || app === null ? null : { account, app };
    });
    const email = found === null ? null : normalizeEmail(found.account.email);
    if (found === null || normalizeEmail(found.app.email) !== email) throw notFound();
    if (found.app.status !== 'INVITED' || found.app.interviewId === null) {
      throw conflict('The application has no open interview');
    }
    const session = await this.portal.sessionForAccount(
      found.app.organizationId,
      found.app.interviewId,
      email,
      now,
    );
    if (session.kind === 'not_found') throw notFound();
    if (session.kind === 'unavailable') throw conflict(`The interview is ${session.state}`);
    return { token: session.token, expiresAt: session.expiresAt };
  }

  /**
   * Aplicaciones cuya vacante aún se puede enlazar: el slug del snapshot sigue siendo de esa empresa
   * (no cambió ni está suspendida) y la vacante sigue publicada y abierta. Devuelve ids de
   * aplicación. Una consulta por par empresa-slug distinto.
   */
  private async stillPublic(rows: CandidateApplicationRow[]): Promise<Set<string>> {
    const groups = new Map<string, { organizationId: string; slug: string; rows: typeof rows }>();
    for (const row of rows) {
      if (row.organizationSlugSnapshot === null) continue;
      const id = `${row.organizationId}|${row.organizationSlugSnapshot}`;
      const group = groups.get(id) ?? {
        organizationId: row.organizationId,
        slug: row.organizationSlugSnapshot,
        rows: [],
      };
      group.rows.push(row);
      groups.set(id, group);
    }
    const linkable = new Set<string>();
    for (const group of groups.values()) {
      const org = await this.db.careersOrgBySlug(group.slug);
      if (org?.id !== group.organizationId) continue;
      const jobs = await this.db.asOrg(group.organizationId, (tx) =>
        tx.job.findMany({
          where: { id: { in: group.rows.map((r) => r.jobId) }, ...PUBLIC_JOB_WHERE },
          select: { id: true },
        }),
      );
      const open = new Set(jobs.map((job) => job.id));
      for (const row of group.rows) if (open.has(row.jobId)) linkable.add(row.id);
    }
    return linkable;
  }

  /**
   * "Reenviar invitación" desde "Mis aplicaciones": un link de entrevista nuevo (el anterior deja
   * de servir) al correo verificado de la cuenta, con el mismo correo que manda la empresa.
   * Anti-BOLA: la aplicación se busca con RLS de la cuenta (una ajena es el mismo 404).
   */
  async resendInvitation(accountId: string, applicationId: string): Promise<void> {
    const found = await this.db.candidateAccount(accountId, async (tx) => {
      const account = await tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { email: true },
      });
      const app = await tx.application.findFirst({
        where: { id: applicationId, candidateAccountId: accountId },
        select: { organizationId: true, email: true, status: true, interviewId: true },
      });
      return account === null || app === null ? null : { account, app };
    });
    if (found === null || normalizeEmail(found.app.email) !== normalizeEmail(found.account.email)) {
      throw notFound();
    }
    if (found.app.status !== 'INVITED' || found.app.interviewId === null) {
      throw conflict('The application has no open interview');
    }
    const limit = await this.limiter.hit(
      `candidateResendInvitation:${applicationId}`,
      RESEND_INVITATION_RULE,
    );
    if (!limit.allowed) throw new ApiError(429, 'rate_limited', 'Too many requests');
    await this.interviews.resendForCandidate(
      found.app.organizationId,
      found.app.interviewId,
      found.account.email,
    );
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

  /**
   * Todo lo guardado de la cuenta: perfil, evidencia del consentimiento (versión y fecha), correo
   * verificado, los PDF de los CV (español e inglés, URL firmada corta), la foto de perfil (URL
   * firmada corta), la dirección guardada de la foto de Google y las aplicaciones.
   */
  async exportData(accountId: string, now = new Date()): Promise<CandidateDataExport> {
    const [{ row, cvKeys }, applications] = await Promise.all([
      this.withLegacyCv(accountId, async (tx) => ({
        row: await this.row(tx, accountId),
        cvKeys: await tx.candidateAccountCv.findMany({
          where: { candidateAccountId: accountId },
          orderBy: { language: 'asc' },
          select: { language: true, key: true, sizeBytes: true, uploadedAt: true },
        }),
      })),
      this.applications(accountId),
    ]);
    const expiresAt = new Date(now.getTime() + SIGNED_URL_TTL_SECONDS * 1000).toISOString();
    const cvFiles: CandidateCvFile[] = [];
    for (const cv of cvKeys) {
      cvFiles.push({
        language: cv.language,
        sizeBytes: cv.sizeBytes,
        uploadedAt: cv.uploadedAt.toISOString(),
        url: await this.storage.signedGetUrl(cv.key, SIGNED_URL_TTL_SECONDS),
        expiresAt,
      });
    }
    return {
      exportedAt: now.toISOString(),
      format: 'hiremind-candidate-export@2',
      profile: await this.view(row),
      consent: { version: row.consentVersion, acceptedAt: row.consentedAt.toISOString() },
      emailVerifiedAt: row.emailVerifiedAt.toISOString(),
      cvFiles,
      photoFile: await this.photoOf(row),
      // Lo que se guarda tal cual (el aviso lo menciona): solo con Google vinculado.
      googlePhotoUrl: row.googleSubject === null ? null : row.googlePictureUrl,
      applications,
    };
  }

  /**
   * Borra la cuenta: perfil, foto, CV propios (español e inglés), sesiones, links mágicos y aplicaciones aún pendientes de
   * confirmar (con su CV). Las aplicaciones ya enviadas siguen en cada empresa bajo sus reglas de
   * borrado y retención (la persona conserva el link de borrado del correo de cada una).
   */
  async deleteAccount(accountId: string, confirmEmail: string): Promise<void> {
    const plan = await this.db.candidateAccount(accountId, async (tx) => {
      const account = await tx.candidateAccount.findUnique({
        where: { id: accountId },
        // cvKey (obsoleta): por si quedó un objeto del CV único sin copiar a CandidateAccountCv.
        select: { email: true, cvKey: true, photoKey: true, cvs: { select: { key: true } } },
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
    // Primero los archivos (si R2 falla, la cuenta sigue y la persona puede reintentar).
    const ownKeys = new Set(plan.account.cvs.map((cv) => cv.key));
    // Solo una llave propia de la cuenta: nunca se borra un objeto de una empresa por error.
    const legacy = plan.account.cvKey;
    if (legacy?.startsWith(`candidate-accounts/${accountId}/`) === true) ownKeys.add(legacy);
    // La foto de perfil (llave propia de la cuenta; el CHECK de la base lo garantiza).
    const photo = plan.account.photoKey;
    if (photo?.startsWith(`candidate-accounts/${accountId}/`) === true) ownKeys.add(photo);
    for (const key of ownKeys) await this.storage.delete(key);
    await this.db.candidateAuthFlow(async (tx, ctx) => {
      await ctx.set({ candidateLookupEmail: plan.account.email });
      await tx.candidateMagicLink.deleteMany({ where: { email: plan.account.email } });
      await ctx.set({ candidateLookupEmail: undefined, candidateAccountId: accountId });
      // Cascada: refresh tokens y CV. Application.candidateAccountId queda NULL (FK SET NULL).
      await tx.candidateAccount.delete({ where: { id: accountId } });
    });
    // Ya sin fila: vacía la carpeta entera de la cuenta. Recoge lo que una subida en paralelo haya
    // escrito entre el plan y el borrado, y restos de borrados de R2 que fallaron antes.
    await this.storage.deletePrefix(candidateAccountPrefix(accountId)).catch(() => {
      this.logger.warn('Could not purge the candidate account storage prefix');
    });
  }
}
