import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  CANDIDATE_CV_LANGUAGES,
  CANDIDATE_PHOTO_URL_TTL_SECONDS,
  CANDIDATE_REFRESH_TTL_SECONDS,
  type CandidateSession,
} from '@hiremind/shared';
import { generateOpaqueToken, hashToken, TokenService } from '../auth/token.service.js';
import { unauthorized } from '../common/api-error.js';
import type { Tx } from '../db/db.service.js';
import { StorageService } from '../storage/storage.service.js';

export interface IssuedCandidateSession {
  accessToken: string;
  refreshToken: string;
  refreshTokenId: string;
  session: CandidateSession;
}

/**
 * Sesiones del reino de candidatos (espejo de SessionService de empresa). Requiere que la
 * transacción ya tenga app.current_candidate_account fijado con la cuenta.
 */
@Injectable()
export class CandidateSessionService {
  constructor(
    private readonly tokens: TokenService,
    private readonly storage: StorageService,
  ) {}

  async describe(tx: Tx, accountId: string): Promise<CandidateSession> {
    const account = await tx.candidateAccount.findUnique({
      where: { id: accountId },
      select: {
        id: true,
        email: true,
        name: true,
        locale: true,
        photoKey: true,
        cvs: { select: { language: true } },
      },
    });
    if (account === null) throw unauthorized();
    const languages = new Set(account.cvs.map((cv) => cv.language));
    // La foto solo viaja a la propia persona, como URL firmada corta (la llave nunca sale).
    const photoUrl =
      account.photoKey === null
        ? null
        : await this.storage.signedGetUrl(account.photoKey, CANDIDATE_PHOTO_URL_TTL_SECONDS);
    return {
      account: {
        id: account.id,
        email: account.email,
        name: account.name,
        locale: account.locale,
        hasCv: languages.size > 0,
        cvLanguages: CANDIDATE_CV_LANGUAGES.filter((language) => languages.has(language)),
        photoUrl,
      },
    };
  }

  /** Crea un refresh token (familia nueva o rotación) y firma el access token del candidato. */
  async issue(
    tx: Tx,
    params: { accountId: string; familyId?: string },
  ): Promise<IssuedCandidateSession> {
    const session = await this.describe(tx, params.accountId);
    const refreshToken = generateOpaqueToken();
    const refreshTokenId = randomUUID();
    await tx.candidateRefreshToken.create({
      data: {
        id: refreshTokenId,
        tokenHash: hashToken(refreshToken),
        familyId: params.familyId ?? randomUUID(),
        candidateAccountId: params.accountId,
        expiresAt: new Date(Date.now() + CANDIDATE_REFRESH_TTL_SECONDS * 1000),
      },
    });
    const accessToken = await this.tokens.signCandidateAccount(params.accountId);
    return { accessToken, refreshToken, refreshTokenId, session };
  }
}
