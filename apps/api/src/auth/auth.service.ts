import { randomBytes, randomUUID } from 'node:crypto';
import { HttpException, Injectable } from '@nestjs/common';
import type { Locale, LoginRequest, RegisterRequest, SessionResponse } from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { conflict, invalidCredentials } from '../common/api-error.js';
import { LOGIN_FAILURE_RULE } from '../common/rate-limit/rate-limit.guard.js';
import { RateLimiter } from '../common/rate-limit/rate-limiter.js';
import { DbService, type DbContextHandle, type Tx } from '../db/db.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PasswordService } from './password.service.js';
import { type IssuedSession, SessionService } from './session.service.js';
import { hashToken, opaqueTokenSchema } from './token.service.js';

export type RefreshOutcome =
  { kind: 'ok'; issued: IssuedSession } | { kind: 'invalid' } | { kind: 'reused' };

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Slug legible + sufijo aleatorio: único sin revelar cuántas empresas existen. */
export function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = randomBytes(4).toString('hex').slice(0, 6);
  return base.length > 0 ? `${base}-${suffix}` : `org-${suffix}`;
}

// Clave del contador de fallos por cuenta: hash del email, para no guardar PII en memoria.
const loginFailureKey = (email: string) => `login-fail:${hashToken(email)}`;

async function revokeFamily(tx: Tx, familyId: string, now: Date): Promise<void> {
  await tx.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: now },
  });
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
  ) {}

  async register(input: RegisterRequest): Promise<IssuedSession> {
    const passwordHash = await this.passwords.hash(input.password);
    try {
      return await this.db.authFlow((tx, ctx) =>
        this.createOrganizationWithOwner(tx, ctx, {
          organizationName: input.organizationName,
          user: { email: input.email, name: input.name, locale: input.locale, passwordHash },
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('An account with this email already exists');
      throw error;
    }
  }

  /**
   * Crea empresa + usuario + membresía OWNER y emite la sesión, dentro de la transacción dada.
   * Lo usan el registro con contraseña y el de Google (`passwordHash` null y su OAuthIdentity).
   */
  async createOrganizationWithOwner(
    tx: Tx,
    ctx: DbContextHandle,
    input: {
      organizationName: string;
      user: { email: string; name: string; locale: Locale; passwordHash: string | null };
      googleSubject?: string;
    },
  ): Promise<IssuedSession> {
    const orgId = randomUUID();
    const userId = randomUUID();
    // Los ids se generan aquí para fijar el contexto RLS antes de insertar.
    await ctx.set({ orgId, userId });
    await tx.organization.create({
      data: { id: orgId, name: input.organizationName, slug: slugify(input.organizationName) },
    });
    await tx.user.create({ data: { id: userId, ...input.user } });
    if (input.googleSubject !== undefined) {
      await tx.oAuthIdentity.create({
        data: {
          provider: 'GOOGLE',
          subject: input.googleSubject,
          userId,
          email: input.user.email,
        },
      });
    }
    await tx.membership.create({ data: { organizationId: orgId, userId, role: 'OWNER' } });
    await audit(tx, {
      organizationId: orgId,
      actorId: userId,
      action: 'organization.registered',
      targetType: 'Organization',
      targetId: orgId,
      after: {
        name: input.organizationName,
        ownerId: userId,
        via: input.googleSubject === undefined ? 'password' : 'google',
      },
    });
    return this.sessions.issue(tx, { userId, orgId });
  }

  async login(input: LoginRequest): Promise<IssuedSession> {
    const failureKey = loginFailureKey(input.email);
    const blocked = await this.limiter.check(failureKey, LOGIN_FAILURE_RULE);
    if (!blocked.allowed) {
      throw new HttpException({ error: 'rate_limited', message: 'Too many requests' }, 429);
    }

    // 1) Búsqueda exacta por email (RLS solo deja ver esa fila).
    const user = await this.db.authFlow(async (tx, ctx) => {
      await ctx.set({ lookupEmail: input.email });
      return tx.user.findUnique({
        where: { email: input.email },
        select: { id: true, passwordHash: true },
      });
    });

    // 2) Verificación fuera de la transacción; con email inexistente se gasta el mismo tiempo.
    // Una cuenta creada solo con Google (sin contraseña) responde igual que un email inexistente.
    const valid =
      user === null || user.passwordHash === null
        ? await this.passwords.verifyDummy(input.password)
        : await this.passwords.verify(user.passwordHash, input.password);

    const issued =
      user !== null && valid
        ? await this.db.authFlow(async (tx, ctx) => {
            await ctx.set({ userId: user.id });
            const membership = await tx.membership.findFirst({
              where: { userId: user.id },
              orderBy: { createdAt: 'asc' },
              select: { organizationId: true },
            });
            if (membership === null) return null;
            await ctx.set({ orgId: membership.organizationId });
            return this.sessions.issue(tx, { userId: user.id, orgId: membership.organizationId });
          })
        : null;

    if (issued === null) {
      await this.limiter.hit(failureKey, LOGIN_FAILURE_RULE);
      throw invalidCredentials();
    }
    await this.limiter.reset(failureKey);
    return issued;
  }

  /**
   * Rotación con detección de reuso: cada refresh token sirve una sola vez. Presentar uno ya
   * rotado (o revocado) significa que alguien más lo tiene: se revoca toda la familia.
   */
  async refresh(rawToken: string | undefined): Promise<RefreshOutcome> {
    const parsed = opaqueTokenSchema.safeParse(rawToken);
    if (!parsed.success) return { kind: 'invalid' };
    const tokenHash = hashToken(parsed.data);
    const now = new Date();

    return this.db.authFlow(async (tx, ctx): Promise<RefreshOutcome> => {
      await ctx.set({ lookupHash: tokenHash });
      const current = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (current === null) return { kind: 'invalid' };
      await ctx.set({
        lookupHash: undefined,
        userId: current.userId,
        orgId: current.organizationId,
      });

      // F8 · Personas: cuenta suspendida. Sus tokens ya se revocaron al suspender; esto evita
      // tomarlos por un reuso (falsa alarma en la bitácora) y cubre cualquier token que quedara.
      const owner = await tx.user.findUnique({
        where: { id: current.userId },
        select: { suspendedAt: true },
      });
      if (owner === null || owner.suspendedAt !== null) {
        await revokeFamily(tx, current.familyId, now);
        return { kind: 'invalid' };
      }

      if (current.revokedAt !== null) {
        await revokeFamily(tx, current.familyId, now);
        await audit(tx, {
          organizationId: current.organizationId,
          actorId: current.userId,
          action: 'auth.refresh_reuse_detected',
          targetType: 'RefreshTokenFamily',
          targetId: current.familyId,
        });
        return { kind: 'reused' };
      }
      if (current.expiresAt <= now) return { kind: 'invalid' };

      const membership = await tx.membership.findUnique({
        where: {
          organizationId_userId: { organizationId: current.organizationId, userId: current.userId },
        },
        select: { id: true },
      });
      if (membership === null) {
        await revokeFamily(tx, current.familyId, now);
        return { kind: 'invalid' };
      }

      // Reclamo atómico: si dos requests usan el mismo token a la vez, solo uno gana.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (claimed.count !== 1) {
        await revokeFamily(tx, current.familyId, now);
        return { kind: 'reused' };
      }
      const issued = await this.sessions.issue(tx, {
        userId: current.userId,
        orgId: current.organizationId,
        familyId: current.familyId,
      });
      await tx.refreshToken.update({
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
    await this.db.authFlow(async (tx, ctx) => {
      await ctx.set({ lookupHash: tokenHash });
      const current = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (current === null) return;
      await ctx.set({
        lookupHash: undefined,
        userId: current.userId,
        orgId: current.organizationId,
      });
      await revokeFamily(tx, current.familyId, new Date());
    });
  }

  me(userId: string, orgId: string): Promise<SessionResponse> {
    return this.db.tenant((tx) => this.sessions.describe(tx, userId, orgId));
  }
}
