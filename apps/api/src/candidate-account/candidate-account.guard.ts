import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { CANDIDATE_ACCOUNT_COOKIES } from '@hiremind/shared';
import type { Request } from 'express';
import { readCookie } from '../auth/cookies.js';
import { TokenService } from '../auth/token.service.js';
import { unauthorized } from '../common/api-error.js';
import { DbService } from '../db/db.service.js';
import { getTenantStore } from '../db/tenant-context.js';

/**
 * Guard del reino de candidatos: SOLO acepta la cookie hm_ca con la audiencia de cuentas de
 * candidato. Ignora por completo hm_at (empresa) y hm_cs (sesión de entrevista). Verifica en la
 * base que la cuenta siga existiendo: una cuenta borrada pierde el acceso en la siguiente petición.
 */
@Injectable()
export class CandidateAccountGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly db: DbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const token = readCookie(req.cookies, CANDIDATE_ACCOUNT_COOKIES.access);
    if (token === undefined) throw unauthorized();
    const accountId = await this.tokens.verifyCandidateAccount(token);
    if (accountId === null) throw unauthorized('Invalid or expired session');

    const store = getTenantStore();
    if (store === undefined) throw new Error('Tenant context middleware is not installed');
    // Reino aparte: nunca convive con un contexto de empresa en el mismo request.
    if (store.orgId !== undefined || store.userId !== undefined) throw unauthorized();

    const exists = await this.db.candidateAccount(accountId, (tx) =>
      tx.candidateAccount.findUnique({ where: { id: accountId }, select: { id: true } }),
    );
    if (exists === null) throw unauthorized('Invalid or expired session');
    store.candidateAccountId = accountId;
    return true;
  }
}

/** Id de la cuenta autenticada. Solo en rutas protegidas por CandidateAccountGuard. */
export const CurrentCandidateAccount = createParamDecorator((): string => {
  const accountId = getTenantStore()?.candidateAccountId;
  if (accountId === undefined) throw unauthorized();
  return accountId;
});
