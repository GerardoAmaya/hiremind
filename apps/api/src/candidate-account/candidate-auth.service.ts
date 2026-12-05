import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  CANDIDATE_MAGIC_LINK_TTL_SECONDS,
  CANDIDATE_OAUTH_TTL_SECONDS,
  CANDIDATE_RETURN_TO_DEFAULT,
  candidateAccountConsentVersionSchema,
  maskEmail,
  sanitizeCandidateReturnTo,
  type ApiEnv,
  type CandidateAccountConsentVersion,
  type CandidateAuthErrorCode,
  type CandidateMagicLinkPreview,
  type CandidateMagicLinkRequest,
  type CandidateSession,
  type Locale,
} from '@hiremind/shared';
import { z } from 'zod';
import { isUniqueViolation } from '../auth/auth.service.js';
import {
  GOOGLE_AUTHORIZE_URL,
  GoogleOidcClient,
  GoogleOidcError,
  safeEqual,
  type GoogleIdentity,
} from '../auth/google/google-oidc.client.js';
import {
  generateOpaqueToken,
  hashToken,
  opaqueTokenSchema,
  TokenService,
} from '../auth/token.service.js';
import { RateLimiter, type RateLimitRule } from '../common/rate-limit/rate-limiter.js';
import { API_ENV } from '../config.js';
import { DbService, type DbContextHandle, type Tx } from '../db/db.service.js';
import { candidateMagicLinkEmail } from '../email/candidate-account-templates.js';
import { EmailService } from '../email/email.service.js';
import {
  CandidateSessionService,
  type IssuedCandidateSession,
} from './candidate-session.service.js';
import { GuestApplicationLinkService } from './guest-application-link.service.js';
import { safeGooglePictureUrl } from './google-photo.js';

/** Links mágicos por dirección y hora (anti email-bombing). Excedido = respuesta neutra, sin correo. */
export const CANDIDATE_MAGIC_LINK_EMAIL_RULE: RateLimitRule = { limit: 3, windowSeconds: 60 * 60 };

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');
const randomToken = () => randomBytes(32).toString('base64url');
const b64url43 = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Contenido de la cookie `hm_coa` (JWT firmado, 10 min, propósito propio del candidato). */
const oauthClaimsSchema = z.object({
  st: b64url43,
  nn: b64url43,
  cv: b64url43,
  rt: z.string().max(512).optional(),
  // Cualquier versión aceptada: una cookie firmada por la revisión anterior durante el despliegue
  // (10 min) sigue sirviendo.
  cs: candidateAccountConsentVersionSchema.optional(),
  lc: z.enum(['es', 'en']).optional(),
});
type OAuthClaims = z.infer<typeof oauthClaimsSchema>;

// Lista blanca de la query de /google/start (valores repetidos o desconocidos se rechazan).
const startQuerySchema = z.strictObject({
  returnTo: z.string().max(512).optional(),
  consent: candidateAccountConsentVersionSchema.optional(),
  locale: z.enum(['es', 'en']).optional(),
});

// Google agrega otros parámetros (scope, authuser, prompt...) que se ignoran.
const callbackQuerySchema = z.object({
  state: z.string().max(128).optional(),
  code: z.string().min(1).max(2048).optional(),
  error: z.string().max(256).optional(),
});

export type CandidateRefreshOutcome =
  { kind: 'ok'; issued: IssuedCandidateSession } | { kind: 'invalid' } | { kind: 'reused' };

export type CandidateGoogleStart =
  | { kind: 'redirect'; url: string; cookie: string }
  | { kind: 'error'; code: CandidateAuthErrorCode };

export type CandidateGoogleCallback =
  | { kind: 'session'; issued: IssuedCandidateSession; returnTo: string }
  | { kind: 'error'; code: CandidateAuthErrorCode };

class CandidateFlowError extends Error {
  constructor(readonly code: CandidateAuthErrorCode) {
    super(`Candidate sign-in failed: ${code}`);
    this.name = 'CandidateFlowError';
  }
}

/** Nombre inicial (editable en "Mi perfil"): el de Google o la parte local del correo. */
function initialName(email: string, name?: string): string {
  const fallback = email.split('@')[0] ?? email;
  // eslint-disable-next-line no-control-regex -- se quitan justo los caracteres de control.
  const clean = (name ?? fallback).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return clean.slice(0, 120) || 'Candidate';
}

function preferredLocale(identity: GoogleIdentity, hint?: Locale): Locale {
  if (hint !== undefined) return hint;
  return identity.locale?.toLowerCase().startsWith('en') === true ? 'en' : 'es';
}

/**
 * Si una cuenta existente marcó la casilla con una versión distinta a la guardada, queda registrada
 * (igual que en el link mágico). Sin casilla o con la misma versión no cambia nada.
 */
function reacceptedConsent(
  stored: string,
  sent: CandidateAccountConsentVersion | undefined,
  now: Date,
): { consentVersion: CandidateAccountConsentVersion; consentedAt: Date } | Record<string, never> {
  return sent === undefined || sent === stored ? {} : { consentVersion: sent, consentedAt: now };
}

async function revokeFamily(tx: Tx, familyId: string, now: Date): Promise<void> {
  await tx.candidateRefreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: now },
  });
}

/**
 * Entrada de las cuentas de candidato: link mágico (un solo uso, hasheado, vence en minutos) y
 * Google (mismo cliente OIDC que las empresas, con callback, cookie y propósito propios). Sin
 * contraseñas. Sesión con refresh rotado y detección de reuso, igual que el reino de empresa.
 */
@Injectable()
export class CandidateAuthService {
  private readonly logger = new Logger('CandidateAuth');

  constructor(
    private readonly db: DbService,
    private readonly tokens: TokenService,
    private readonly sessions: CandidateSessionService,
    private readonly email: EmailService,
    private readonly limiter: RateLimiter,
    private readonly oidc: GoogleOidcClient,
    private readonly guestLinks: GuestApplicationLinkService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  get googleEnabled(): boolean {
    return this.env.GOOGLE_CLIENT_ID !== undefined && this.env.GOOGLE_CLIENT_SECRET !== undefined;
  }

  /** Callback propio del candidato: debe estar registrado en Google Cloud Console. */
  get googleRedirectUri(): string {
    return `${this.env.WEB_BASE_URL}/api/v1/candidate-auth/google/callback`;
  }

  // ---------- Link mágico ----------

  /**
   * Pide un link mágico. La respuesta es siempre la misma (exista o no la cuenta, con el correo
   * limitado o con SMTP caído): nadie puede saber desde fuera si un correo tiene cuenta.
   */
  async requestMagicLink(input: CandidateMagicLinkRequest, now = new Date()): Promise<void> {
    const byEmail = await this.limiter.hit(
      `candidateMagicLinkEmail:${hashToken(input.email)}`,
      CANDIDATE_MAGIC_LINK_EMAIL_RULE,
    );
    if (!byEmail.allowed) return;

    const token = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + CANDIDATE_MAGIC_LINK_TTL_SECONDS * 1000);
    await this.db.candidateAuthFlow(async (tx, ctx) => {
      await ctx.set({ candidateLookupEmail: input.email });
      // Solo el último link pedido sirve: los anteriores sin usar se descartan.
      await tx.candidateMagicLink.deleteMany({ where: { email: input.email, consumedAt: null } });
      await tx.candidateMagicLink.create({
        data: {
          tokenHash: hashToken(token),
          email: input.email,
          locale: input.locale,
          // Sin la casilla queda null: solo sirve para una cuenta que ya existe (ver el canje).
          consentVersion: input.consentVersion ?? null,
          returnTo: sanitizeCandidateReturnTo(input.returnTo),
          expiresAt,
        },
      });
    });
    // Fragmento (#): el token nunca viaja a un servidor ni queda en logs de acceso.
    const message = candidateMagicLinkEmail({
      to: input.email,
      language: input.locale,
      link: `${this.env.WEB_BASE_URL}/candidate/verify#${token}`,
      expiresAt,
    });
    await this.email.send(message).catch((error: unknown) => {
      this.logger.warn(`Candidate magic link email failed (${errorName(error)})`);
    });
  }

  /**
   * Vista previa SIN consumir el link: el correo enmascarado al que entra y si falta aceptar el
   * aviso (cuenta nueva pedida sin la casilla). Así la persona ve a qué cuenta entra antes de
   * confirmar: un link ajeno (login CSRF) no la mete en silencio en la cuenta de otro.
   */
  async previewMagicLink(
    token: string,
    now = new Date(),
  ): Promise<CandidateMagicLinkPreview | null> {
    const tokenHash = hashToken(token);
    return this.db.candidateAuthFlow(async (tx, ctx) => {
      await ctx.set({ candidateLookupHash: tokenHash });
      const link = await tx.candidateMagicLink.findUnique({
        where: { tokenHash },
        select: { email: true, consentVersion: true, consumedAt: true, expiresAt: true },
      });
      if (link === null || link.consumedAt !== null || link.expiresAt <= now) return null;
      let consentRequired = false;
      if (link.consentVersion === null) {
        await ctx.set({ candidateLookupHash: undefined, candidateLookupEmail: link.email });
        const existing = await tx.candidateAccount.findUnique({
          where: { email: link.email },
          select: { id: true },
        });
        consentRequired = existing === null;
      }
      return { email: maskEmail(link.email), consentRequired };
    });
  }

  /**
   * Canjea el link (un solo uso: reclamo atómico). Crea la cuenta si no existe (el correo queda
   * verificado por haber abierto el link) con la versión del aviso aceptada al pedirlo o, si el
   * link no la traía, al confirmar en la pantalla de canje. Sin aviso y sin cuenta: no se consume
   * el link y se devuelve 'consent_required'.
   */
  async verifyMagicLink(
    token: string,
    consentAtVerify?: CandidateAccountConsentVersion,
    now = new Date(),
  ): Promise<{ issued: IssuedCandidateSession; returnTo: string } | 'consent_required' | null> {
    const tokenHash = hashToken(token);
    const result = await this.db.candidateAuthFlow(async (tx, ctx) => {
      await ctx.set({ candidateLookupHash: tokenHash });
      const link = await tx.candidateMagicLink.findUnique({ where: { tokenHash } });
      if (link === null || link.consumedAt !== null || link.expiresAt <= now) return null;
      const consentVersion = link.consentVersion ?? consentAtVerify ?? null;
      await ctx.set({ candidateLookupEmail: link.email });
      const existing = await tx.candidateAccount.findUnique({
        where: { email: link.email },
        select: { id: true, consentVersion: true },
      });
      if (existing === null && consentVersion === null) return 'consent_required';

      const claimed = await tx.candidateMagicLink.updateMany({
        where: { id: link.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) return null;
      await ctx.set({ candidateLookupHash: undefined });

      let accountId: string;
      if (existing === null) {
        accountId = randomUUID();
        await ctx.set({ candidateAccountId: accountId });
        await tx.candidateAccount.create({
          data: {
            id: accountId,
            email: link.email,
            emailVerifiedAt: now,
            hasEmailSignIn: true,
            name: initialName(link.email),
            locale: link.locale,
            // existing === null implica aviso presente (comprobado arriba).
            consentVersion: consentVersion ?? CANDIDATE_ACCOUNT_CONSENT_VERSION,
            consentedAt: now,
          },
        });
      } else {
        accountId = existing.id;
        await ctx.set({ candidateAccountId: accountId });
        await tx.candidateAccount.update({
          where: { id: accountId },
          data: {
            hasEmailSignIn: true,
            emailVerifiedAt: now,
            // Si aceptó un aviso distinto al guardado (la casilla marcada), queda registrado.
            ...(consentVersion === null || existing.consentVersion === consentVersion
              ? {}
              : { consentVersion, consentedAt: now }),
          },
        });
      }
      await ctx.set({ candidateLookupEmail: undefined });
      const issued = await this.sessions.issue(tx, { accountId });
      return {
        issued,
        returnTo: sanitizeCandidateReturnTo(link.returnTo) ?? CANDIDATE_RETURN_TO_DEFAULT,
      };
    });
    // Correo verificado por el link: sus aplicaciones como invitado pasan a la cuenta (tras el
    // commit de la sesión; si falla, entrar sigue funcionando y el próximo ingreso lo reintenta).
    if (result !== null && result !== 'consent_required') {
      await this.guestLinks.linkForAccountSafely(result.issued.session.account.id);
    }
    return result;
  }

  // ---------- Sesión ----------

  async refresh(rawToken: string | undefined): Promise<CandidateRefreshOutcome> {
    const parsed = opaqueTokenSchema.safeParse(rawToken);
    if (!parsed.success) return { kind: 'invalid' };
    const tokenHash = hashToken(parsed.data);
    const now = new Date();
    return this.db.candidateAuthFlow(async (tx, ctx): Promise<CandidateRefreshOutcome> => {
      await ctx.set({ candidateLookupHash: tokenHash });
      const current = await tx.candidateRefreshToken.findUnique({ where: { tokenHash } });
      if (current === null) return { kind: 'invalid' };
      await ctx.set({
        candidateLookupHash: undefined,
        candidateAccountId: current.candidateAccountId,
      });
      if (current.revokedAt !== null) {
        // Reuso de un token ya rotado: alguien más lo tiene. Se revoca toda la sesión.
        await revokeFamily(tx, current.familyId, now);
        this.logger.warn('Candidate refresh token reuse detected');
        return { kind: 'reused' };
      }
      if (current.expiresAt <= now) return { kind: 'invalid' };
      // Reclamo atómico: con dos refresh a la vez, solo uno gana.
      const claimed = await tx.candidateRefreshToken.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (claimed.count !== 1) {
        await revokeFamily(tx, current.familyId, now);
        return { kind: 'reused' };
      }
      const issued = await this.sessions.issue(tx, {
        accountId: current.candidateAccountId,
        familyId: current.familyId,
      });
      await tx.candidateRefreshToken.update({
        where: { id: current.id },
        data: { replacedById: issued.refreshTokenId },
      });
      return { kind: 'ok', issued };
    });
  }

  /** Cierra la sesión revocando toda la familia del refresh token presentado. */
  async logout(rawToken: string | undefined): Promise<void> {
    const parsed = opaqueTokenSchema.safeParse(rawToken);
    if (!parsed.success) return;
    const tokenHash = hashToken(parsed.data);
    await this.db.candidateAuthFlow(async (tx, ctx) => {
      await ctx.set({ candidateLookupHash: tokenHash });
      const current = await tx.candidateRefreshToken.findUnique({ where: { tokenHash } });
      if (current === null) return;
      await ctx.set({
        candidateLookupHash: undefined,
        candidateAccountId: current.candidateAccountId,
      });
      await revokeFamily(tx, current.familyId, new Date());
    });
  }

  me(accountId: string): Promise<CandidateSession> {
    return this.db.candidateAccount(accountId, (tx) => this.sessions.describe(tx, accountId));
  }

  // ---------- Google ----------

  async googleStart(rawQuery: unknown): Promise<CandidateGoogleStart> {
    const clientId = this.env.GOOGLE_CLIENT_ID;
    if (!this.googleEnabled || clientId === undefined) {
      return { kind: 'error', code: 'google_disabled' };
    }
    const query = startQuerySchema.safeParse(rawQuery);
    if (!query.success) return { kind: 'error', code: 'google_failed' };
    const returnTo = sanitizeCandidateReturnTo(query.data.returnTo);
    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    const claims: Record<string, string> = { st: state, nn: nonce, cv: codeVerifier };
    if (returnTo !== null) claims.rt = returnTo;
    if (query.data.consent !== undefined) claims.cs = query.data.consent;
    if (query.data.locale !== undefined) claims.lc = query.data.locale;
    const cookie = await this.tokens.signPurpose(
      'candidate_google_oauth',
      claims,
      CANDIDATE_OAUTH_TTL_SECONDS,
    );
    const url = new URL(GOOGLE_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: this.googleRedirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { kind: 'redirect', url: url.toString(), cookie };
  }

  async googleCallback(
    rawQuery: unknown,
    oauthCookie: string | undefined,
  ): Promise<CandidateGoogleCallback> {
    if (!this.googleEnabled) return { kind: 'error', code: 'google_disabled' };
    try {
      const oauth = await this.tokens.verifyPurpose(
        'candidate_google_oauth',
        oauthCookie,
        oauthClaimsSchema,
      );
      const query = callbackQuerySchema.safeParse(rawQuery);
      if (oauth === null || !query.success) return { kind: 'error', code: 'google_state' };
      // state en tiempo constante: liga la respuesta al navegador que la pidió (anti-CSRF).
      if (query.data.state === undefined || !safeEqual(query.data.state, oauth.st)) {
        return { kind: 'error', code: 'google_state' };
      }
      if (query.data.error !== undefined) return { kind: 'error', code: 'google_cancelled' };
      if (query.data.code === undefined) return { kind: 'error', code: 'google_failed' };

      const { idToken } = await this.oidc.exchangeCode({
        code: query.data.code,
        codeVerifier: oauth.cv,
        redirectUri: this.googleRedirectUri,
      });
      const verified = await this.oidc.verifyIdToken(idToken, oauth.nn);
      const identity = { ...verified, email: verified.email.trim().toLowerCase() };
      if (!identity.emailVerified) return { kind: 'error', code: 'google_unverified' };

      const issued = await this.resolveGoogle(identity, oauth);
      // Google confirmó el correo (email_verified): vincula sus aplicaciones como invitado, solo
      // si ese correo verificado ahora es el de la cuenta.
      await this.guestLinks.linkForAccountSafely(issued.session.account.id, identity.email);
      return {
        kind: 'session',
        issued,
        returnTo: sanitizeCandidateReturnTo(oauth.rt) ?? CANDIDATE_RETURN_TO_DEFAULT,
      };
    } catch (error) {
      if (error instanceof CandidateFlowError) return { kind: 'error', code: error.code };
      const reason =
        error instanceof GoogleOidcError
          ? error.reason
          : isUniqueViolation(error)
            ? 'unique_violation'
            : errorName(error);
      // Solo el motivo técnico, nunca tokens, códigos ni correos.
      this.logger.warn(`Candidate Google callback failed (${reason})`);
      return { kind: 'error', code: 'google_failed' };
    }
  }

  /**
   * Resuelve la cuenta por `sub` (ya vinculada), por correo verificado (vincula Google a la cuenta
   * creada con link mágico) o crea una nueva (exige el aviso aceptado en la pantalla de entrada).
   */
  private resolveGoogle(identity: GoogleIdentity, oauth: OAuthClaims) {
    return this.db.candidateAuthFlow(async (tx, ctx: DbContextHandle) => {
      const now = new Date();
      await ctx.set({ candidateLookupSubject: identity.sub });
      const linked = await tx.candidateAccount.findUnique({
        where: { googleSubject: identity.sub },
        select: { id: true, consentVersion: true },
      });
      await ctx.set({ candidateLookupSubject: undefined });
      // URL de la foto de Google en lista blanca (o null si no trae o no cumple): se refresca en
      // cada entrada; solo se descarga si la persona pulsa "Usar mi foto de Google".
      const googlePictureUrl = safeGooglePictureUrl(identity.picture);
      if (linked !== null) {
        await ctx.set({ candidateAccountId: linked.id });
        await tx.candidateAccount.update({
          where: { id: linked.id },
          data: { googlePictureUrl, ...reacceptedConsent(linked.consentVersion, oauth.cs, now) },
        });
        return this.sessions.issue(tx, { accountId: linked.id });
      }

      await ctx.set({ candidateLookupEmail: identity.email });
      const byEmail = await tx.candidateAccount.findUnique({
        where: { email: identity.email },
        select: { id: true, googleSubject: true, consentVersion: true },
      });
      await ctx.set({ candidateLookupEmail: undefined });
      if (byEmail !== null) {
        // Otra cuenta de Google ya está vinculada a este correo: no se reemplaza en silencio.
        if (byEmail.googleSubject !== null) throw new CandidateFlowError('google_failed');
        await ctx.set({ candidateAccountId: byEmail.id });
        await tx.candidateAccount.update({
          where: { id: byEmail.id },
          data: {
            googleSubject: identity.sub,
            emailVerifiedAt: now,
            googlePictureUrl,
            ...reacceptedConsent(byEmail.consentVersion, oauth.cs, now),
          },
        });
        return this.sessions.issue(tx, { accountId: byEmail.id });
      }

      // Cuenta nueva: solo con el aviso de privacidad aceptado (casilla de la pantalla de entrada).
      // (cs ya viene validada contra las versiones aceptadas al leer la cookie).
      if (oauth.cs === undefined) {
        throw new CandidateFlowError('consent_required');
      }
      const accountId = randomUUID();
      await ctx.set({ candidateAccountId: accountId });
      await tx.candidateAccount.create({
        data: {
          id: accountId,
          email: identity.email,
          emailVerifiedAt: now,
          googleSubject: identity.sub,
          googlePictureUrl,
          name: initialName(identity.email, identity.name),
          locale: preferredLocale(identity, oauth.lc),
          consentVersion: oauth.cs,
          consentedAt: now,
        },
      });
      return this.sessions.issue(tx, { accountId });
    });
  }
}
