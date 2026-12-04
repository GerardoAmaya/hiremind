import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  GOOGLE_OAUTH_TTL_SECONDS,
  GOOGLE_PENDING_TTL_SECONDS,
  googleIntentSchema,
  localeSchema,
  RETURN_TO_DEFAULT,
  sanitizeReturnTo,
  type ApiEnv,
  type GoogleCompleteRequest,
  type GoogleErrorCode,
  type GooglePendingResponse,
  type Locale,
} from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../../audit/audit.js';
import { ApiError, conflict, unauthorized } from '../../common/api-error.js';
import { API_ENV } from '../../config.js';
import { DbService, type DbContextHandle, type Tx } from '../../db/db.service.js';
import type { Invitation } from '../../generated/prisma/client.js';
import { InvitationsService } from '../../invitations/invitations.service.js';
import { AuthService, isUniqueViolation } from '../auth.service.js';
import { type IssuedSession, SessionService } from '../session.service.js';
import { opaqueTokenSchema, TokenService } from '../token.service.js';
import {
  GOOGLE_AUTHORIZE_URL,
  GoogleOidcClient,
  GoogleOidcError,
  safeEqual,
  type GoogleIdentity,
} from './google-oidc.client.js';

/** Error de negocio del flujo: termina en /login?error=<code>. */
export class GoogleFlowError extends Error {
  constructor(readonly code: GoogleErrorCode) {
    super(`Google sign-in failed: ${code}`);
    this.name = 'GoogleFlowError';
  }
}

// state, nonce y code_verifier: 32 bytes aleatorios en base64url (43 caracteres).
const randomToken = () => randomBytes(32).toString('base64url');
const b64url43 = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Contenido de la cookie `hm_oa` (JWT firmado, 10 min). */
const oauthClaimsSchema = z.object({
  st: b64url43,
  nn: b64url43,
  cv: b64url43,
  it: googleIntentSchema,
  inv: opaqueTokenSchema.optional(),
  rt: z.string().optional(),
});
type OAuthClaims = z.infer<typeof oauthClaimsSchema>;

/** Contenido de la cookie `hm_gp` (JWT firmado, 15 min): perfil verificado sin empresa aún. */
const pendingClaimsSchema = z.object({
  sub: z.string().regex(/^[A-Za-z0-9._-]{1,255}$/),
  em: z.email().max(254),
  nm: z.string().min(1).max(100),
  lc: localeSchema,
});

// Lista blanca de la query de /start. Valores repetidos (arrays) o desconocidos se rechazan.
const startQuerySchema = z.strictObject({
  intent: googleIntentSchema.default('login'),
  invite: z.string().max(128).optional(),
  returnTo: z.string().max(2048).optional(),
});

// Query de /callback: Google agrega otros parámetros (scope, authuser, prompt...) que se ignoran.
const callbackQuerySchema = z.object({
  state: z.string().max(128).optional(),
  code: z.string().min(1).max(2048).optional(),
  error: z.string().max(256).optional(),
});

export type StartOutcome =
  { kind: 'redirect'; url: string; cookie: string } | { kind: 'error'; code: GoogleErrorCode };

export type CallbackOutcome =
  | { kind: 'session'; issued: IssuedSession; returnTo: string }
  | { kind: 'pending'; cookie: string }
  | { kind: 'error'; code: GoogleErrorCode };

function displayName(identity: GoogleIdentity): string {
  const fallback = identity.email.split('@')[0] ?? identity.email;
  return (identity.name ?? fallback).slice(0, 100) || 'Google user';
}

function preferredLocale(identity: GoogleIdentity): Locale {
  return identity.locale?.toLowerCase().startsWith('en') === true ? 'en' : 'es';
}

/**
 * Entrada con Google (OpenID Connect, código + PKCE). Toda la verificación criptográfica vive en
 * GoogleOidcClient; aquí se valida state, se resuelve la cuenta y se emite la sesión de siempre.
 */
@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger('GoogleAuth');

  constructor(
    private readonly db: DbService,
    private readonly tokens: TokenService,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly invitations: InvitationsService,
    private readonly oidc: GoogleOidcClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  get enabled(): boolean {
    return this.env.GOOGLE_CLIENT_ID !== undefined && this.env.GOOGLE_CLIENT_SECRET !== undefined;
  }

  /** Debe coincidir exactamente con el registrado en Google Cloud Console. */
  get redirectUri(): string {
    return `${this.env.WEB_BASE_URL}/api/v1/auth/google/callback`;
  }

  async start(rawQuery: unknown): Promise<StartOutcome> {
    const clientId = this.env.GOOGLE_CLIENT_ID;
    if (!this.enabled || clientId === undefined) return { kind: 'error', code: 'google_disabled' };
    const query = startQuerySchema.safeParse(rawQuery);
    if (!query.success) return { kind: 'error', code: 'google_failed' };

    let invite: string | undefined;
    if (query.data.intent === 'invite') {
      const parsed = opaqueTokenSchema.safeParse(query.data.invite);
      if (!parsed.success) return { kind: 'error', code: 'google_invite' };
      invite = parsed.data;
    }
    // Un returnTo fuera de la lista blanca se descarta (se usa /app), nunca se sigue.
    const returnTo = sanitizeReturnTo(query.data.returnTo);

    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    const claims: Record<string, string> = {
      st: state,
      nn: nonce,
      cv: codeVerifier,
      it: query.data.intent,
    };
    if (invite !== undefined) claims.inv = invite;
    if (returnTo !== null) claims.rt = returnTo;
    const cookie = await this.tokens.signPurpose('google_oauth', claims, GOOGLE_OAUTH_TTL_SECONDS);

    const url = new URL(GOOGLE_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: this.redirectUri,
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

  async callback(rawQuery: unknown, oauthCookie: string | undefined): Promise<CallbackOutcome> {
    if (!this.enabled) return { kind: 'error', code: 'google_disabled' };
    try {
      const oauth = await this.tokens.verifyPurpose('google_oauth', oauthCookie, oauthClaimsSchema);
      const query = callbackQuerySchema.safeParse(rawQuery);
      if (oauth === null || !query.success) return { kind: 'error', code: 'google_state' };
      // state en tiempo constante: liga la respuesta de Google al navegador que la pidió (anti-CSRF).
      if (query.data.state === undefined || !safeEqual(query.data.state, oauth.st)) {
        return { kind: 'error', code: 'google_state' };
      }
      if (query.data.error !== undefined) return { kind: 'error', code: 'google_cancelled' };
      if (query.data.code === undefined) return { kind: 'error', code: 'google_failed' };

      const { idToken } = await this.oidc.exchangeCode({
        code: query.data.code,
        codeVerifier: oauth.cv,
        redirectUri: this.redirectUri,
      });
      const verified = await this.oidc.verifyIdToken(idToken, oauth.nn);
      // Mismo formato que el resto de la app (correos en minúsculas y sin espacios).
      const identity = { ...verified, email: verified.email.trim().toLowerCase() };
      if (!identity.emailVerified) return { kind: 'error', code: 'google_unverified' };

      const issued = await this.resolve(identity, oauth);
      if (issued === null) {
        const cookie = await this.tokens.signPurpose(
          'google_pending',
          {
            sub: identity.sub,
            em: identity.email,
            nm: displayName(identity),
            lc: preferredLocale(identity),
          },
          GOOGLE_PENDING_TTL_SECONDS,
        );
        return { kind: 'pending', cookie };
      }
      return {
        kind: 'session',
        issued,
        returnTo: sanitizeReturnTo(oauth.rt) ?? RETURN_TO_DEFAULT,
      };
    } catch (error) {
      if (error instanceof GoogleFlowError) return { kind: 'error', code: error.code };
      // F8 · Personas: cuenta suspendida (la lanza SessionService al emitir la sesión).
      if (error instanceof ApiError && error.code === 'account_suspended') {
        return { kind: 'error', code: 'google_suspended' };
      }
      // Solo el motivo técnico, nunca tokens, códigos ni correos.
      const reason =
        error instanceof GoogleOidcError
          ? error.reason
          : error instanceof Error
            ? error.name
            : 'UnknownError';
      this.logger.warn(`Google callback failed (${reason})`);
      return { kind: 'error', code: 'google_failed' };
    }
  }

  /**
   * Resuelve la cuenta: por `sub` (ya vinculada), por correo verificado (vincula) o por
   * invitación. Devuelve null si es una persona nueva sin invitación (debe nombrar su empresa).
   * Todo en una transacción: si algo falla, ni el vínculo ni la invitación quedan a medias.
   */
  private resolve(identity: GoogleIdentity, oauth: OAuthClaims): Promise<IssuedSession | null> {
    return this.db.authFlow(async (tx, ctx) => {
      // La invitación se reclama primero: si no es válida o es para otro correo, no se toca nada.
      const invitation =
        oauth.it === 'invite' ? await this.claimInvitation(tx, ctx, oauth.inv, identity) : null;

      await ctx.set({ lookupSubject: identity.sub });
      const linked = await tx.oAuthIdentity.findUnique({
        where: { provider_subject: { provider: 'GOOGLE', subject: identity.sub } },
        select: { userId: true },
      });
      await ctx.set({ lookupSubject: undefined });

      let userId = linked?.userId;
      let newlyLinked = false;
      if (userId === undefined) {
        await ctx.set({ lookupEmail: identity.email });
        const byEmail = await tx.user.findUnique({
          where: { email: identity.email },
          select: { id: true },
        });
        await ctx.set({ lookupEmail: undefined });
        if (byEmail !== null) {
          // Google verificó el correo: prueba que la persona es dueña de la cuenta existente.
          userId = byEmail.id;
          await ctx.set({ userId });
          await this.link(tx, userId, identity);
          newlyLinked = true;
        }
      } else {
        await ctx.set({ userId });
      }

      if (invitation !== null) {
        if (userId === undefined) {
          userId = randomUUID();
          await ctx.set({ userId });
          await tx.user.create({
            data: {
              id: userId,
              email: identity.email,
              passwordHash: null,
              name: displayName(identity),
              locale: preferredLocale(identity),
            },
          });
          await this.link(tx, userId, identity);
        } else if (newlyLinked) {
          await this.auditLink(tx, invitation.organizationId, userId);
        }
        const member = await tx.membership.findUnique({
          where: {
            organizationId_userId: { organizationId: invitation.organizationId, userId },
          },
          select: { id: true },
        });
        if (member === null) await this.invitations.join(tx, invitation, userId, 'google');
        return this.sessions.issue(tx, { userId, orgId: invitation.organizationId });
      }

      if (userId === undefined) return null;
      const membership = await tx.membership.findFirst({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: { organizationId: true },
      });
      if (membership === null) throw new GoogleFlowError('google_failed');
      await ctx.set({ orgId: membership.organizationId });
      if (newlyLinked) await this.auditLink(tx, membership.organizationId, userId);
      return this.sessions.issue(tx, { userId, orgId: membership.organizationId });
    });
  }

  /** Reclama la invitación (un solo uso) solo si es para el correo que Google verificó. */
  private async claimInvitation(
    tx: Tx,
    ctx: DbContextHandle,
    token: string | undefined,
    identity: GoogleIdentity,
  ): Promise<Invitation> {
    let invitation: Invitation;
    try {
      invitation = await this.invitations.claim(tx, ctx, token ?? '', new Date());
    } catch (error) {
      if (error instanceof ApiError) throw new GoogleFlowError('google_invite');
      throw error;
    }
    // La invitación es para un correo concreto: otra cuenta de Google no puede usarla.
    if (!safeEqual(invitation.email, identity.email)) throw new GoogleFlowError('google_invite');
    return invitation;
  }

  private async link(tx: Tx, userId: string, identity: GoogleIdentity): Promise<void> {
    await tx.oAuthIdentity.create({
      data: { provider: 'GOOGLE', subject: identity.sub, userId, email: identity.email },
    });
  }

  private auditLink(tx: Tx, organizationId: string, userId: string): Promise<void> {
    return audit(tx, {
      organizationId,
      actorId: userId,
      action: 'auth.google_linked',
      targetType: 'User',
      targetId: userId,
    });
  }

  /** Quién se está registrando (para la pantalla de "nombra tu empresa"). */
  async pending(cookie: string | undefined): Promise<GooglePendingResponse> {
    const claims = await this.tokens.verifyPurpose('google_pending', cookie, pendingClaimsSchema);
    if (claims === null) throw unauthorized('Google sign-up expired');
    return { email: claims.em, name: claims.nm };
  }

  /** Crea usuario (sin contraseña) + identidad + empresa + OWNER en una sola transacción. */
  async complete(cookie: string | undefined, input: GoogleCompleteRequest): Promise<IssuedSession> {
    const claims = await this.tokens.verifyPurpose('google_pending', cookie, pendingClaimsSchema);
    if (claims === null) throw unauthorized('Google sign-up expired');
    try {
      return await this.db.authFlow((tx, ctx) =>
        this.auth.createOrganizationWithOwner(tx, ctx, {
          organizationName: input.organizationName,
          user: { email: claims.em, name: claims.nm, locale: input.locale, passwordHash: null },
          googleSubject: claims.sub,
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('An account with this email already exists');
      throw error;
    }
  }
}
