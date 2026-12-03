import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { REFRESH_TOKEN_TTL_SECONDS, type SessionResponse } from '@hiremind/shared';
import { unauthorized } from '../common/api-error.js';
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
      select: { id: true, email: true, name: true, locale: true },
    });
    const organization = await tx.organization.findUnique({
      where: { id: orgId },
      select: { id: true, name: true, slug: true },
    });
    const membership = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId } },
      select: { role: true },
    });
    if (user === null || organization === null || membership === null) throw unauthorized();
    return { user, organization, role: membership.role };
  }

  /** Crea un refresh token (nueva familia o rotación de una existente) y firma el access token. */
  async issue(
    tx: Tx,
    params: { userId: string; orgId: string; familyId?: string },
  ): Promise<IssuedSession> {
    const refreshToken = generateOpaqueToken();
    const refreshTokenId = randomUUID();
    await tx.refreshToken.create({
      data: {
        id: refreshTokenId,
        tokenHash: hashToken(refreshToken),
        familyId: params.familyId ?? randomUUID(),
        userId: params.userId,
        organizationId: params.orgId,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
      },
    });
    const session = await this.describe(tx, params.userId, params.orgId);
    const accessToken = await this.tokens.signAccess({
      userId: params.userId,
      orgId: params.orgId,
    });
    return { accessToken, refreshToken, refreshTokenId, session };
  }
}
