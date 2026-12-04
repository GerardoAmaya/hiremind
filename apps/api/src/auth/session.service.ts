import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { REFRESH_TOKEN_TTL_SECONDS, type SessionResponse } from '@hiremind/shared';
import { accountSuspended, unauthorized } from '../common/api-error.js';
import type { Tx } from '../db/db.service.js';
import { generateOpaqueToken, hashToken, TokenService } from './token.service.js';

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  refreshTokenId: string;
  session: SessionResponse;
}

/** Emite y describe sesiones. Requiere que la transacción ya tenga el contexto RLS de usuario y empresa. */
@Injectable()
export class SessionService {
  constructor(private readonly tokens: TokenService) {}

  async describe(tx: Tx, userId: string, orgId: string): Promise<SessionResponse> {
    // Secuencial: una transacción interactiva usa una sola conexión.
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        locale: true,
        isPlatformAdmin: true,
        suspendedAt: true,
      },
    });
    // F8 · Personas: toda sesión pasa por aquí (contraseña, refresh, Google, invitación, demo).
    // Una cuenta suspendida no recibe sesión; la transacción que llama se revierte entera (p. ej.
    // la invitación no queda consumida).
    if (user !== null && user.suspendedAt !== null) throw accountSuspended();
    const organization = await tx.organization.findUnique({
      where: { id: orgId },
      select: {
        id: true,
        name: true,
        slug: true,
        suspendedAt: true,
        isDemo: true,
        demoExpiresAt: true,
      },
    });
    const membership = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId } },
      select: { role: true },
    });
    if (user === null || organization === null || membership === null) throw unauthorized();
    const publicUser = { id: user.id, email: user.email, name: user.name, locale: user.locale };
    const isPlatformAdmin = user.isPlatformAdmin;
    return {
      // F8: la bandera solo viaja cuando es true (para mostrar /admin); la API la re-verifica.
      user: isPlatformAdmin ? { ...publicUser, isPlatformAdmin: true } : publicUser,
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.suspendedAt === null ? 'ACTIVE' : 'SUSPENDED',
        demo:
          organization.isDemo && organization.demoExpiresAt !== null
            ? { expiresAt: organization.demoExpiresAt.toISOString() }
            : null,
      },
      role: membership.role,
    };
  }

  /** Crea un refresh token (nueva familia o rotación de una existente) y firma el access token. */
  async issue(
    tx: Tx,
    params: { userId: string; orgId: string; familyId?: string },
  ): Promise<IssuedSession> {
    const refreshToken = generateOpaqueToken();
    const refreshTokenId = randomUUID();
    const session = await this.describe(tx, params.userId, params.orgId);
    // F8: en una demo, la sesión no sobrevive a la empresa (vence con ella).
    const defaultExpiry = Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000;
    const demoExpiry = session.organization.demo?.expiresAt;
    const expiresAt = new Date(
      demoExpiry === undefined ? defaultExpiry : Math.min(defaultExpiry, Date.parse(demoExpiry)),
    );
    await tx.refreshToken.create({
      data: {
        id: refreshTokenId,
        tokenHash: hashToken(refreshToken),
        familyId: params.familyId ?? randomUUID(),
        userId: params.userId,
        organizationId: params.orgId,
        expiresAt,
      },
    });
    const accessToken = await this.tokens.signAccess({
      userId: params.userId,
      orgId: params.orgId,
    });
    return { accessToken, refreshToken, refreshTokenId, session };
  }
}
