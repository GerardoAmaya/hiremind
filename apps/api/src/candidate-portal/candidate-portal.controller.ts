import {
  Body,
  type CanActivate,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  CANDIDATE_SESSION_COOKIE,
  candidateSessionRequestSchema,
  consentRequestSchema,
  type ApiEnv,
  type ConsentRequest,
} from '@hiremind/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { readCookie } from '../auth/cookies.js';
import { type CandidateClaims, TokenService } from '../auth/token.service.js';
import { unauthorized } from '../common/api-error.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { getTenantStore } from '../db/tenant-context.js';
import { orgOpenForCandidates } from '../platform/org-policy.service.js';
import { CandidatePortalService, type CandidateInterviewView } from './candidate-portal.service.js';

// La web llega por el rewrite /api/* -> API: la cookie solo viaja a las rutas del candidato.
export const CANDIDATE_COOKIE_PATH = '/api/v1/candidate';

/**
 * Cookie hm_cs de la sesión de entrevista. La fijan el canje del link del correo y "Ir a la
 * entrevista" de la cuenta de candidato, con exactamente las mismas opciones.
 */
export function setInterviewSessionCookie(
  res: Response,
  env: ApiEnv,
  session: { token: string; expiresAt: Date },
): void {
  res.cookie(CANDIDATE_SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: CANDIDATE_COOKIE_PATH,
    expires: session.expiresAt,
  });
}

/**
 * Borra la cookie hm_cs con las mismas opciones con que se fijó. Al cerrar sesión o borrar la cuenta
 * de candidato: una entrevista abierta desde "Mis aplicaciones" no queda viva en un equipo
 * compartido (el JWT es sin estado; sin la cookie, el navegador ya no la presenta).
 */
export function clearInterviewSessionCookie(res: Response, env: ApiEnv): void {
  res.clearCookie(CANDIDATE_SESSION_COOKIE, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: CANDIDATE_COOKIE_PATH,
  });
}

/**
 * Verifica la cookie hm_cs (JWT con audiencia de candidato) y fija el contexto de empresa de esa
 * única entrevista. La validez contra la base (link vigente, estado) la revisa el servicio.
 */
@Injectable()
export class CandidateSessionGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly db: DbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const token = readCookie(req.cookies, CANDIDATE_SESSION_COOKIE);
    if (token === undefined) throw unauthorized();
    const claims = await this.tokens.verifyCandidate(token);
    if (claims === null) throw unauthorized('Invalid or expired session');
    const store = getTenantStore();
    if (store === undefined) throw new Error('Tenant context middleware is not installed');
    store.orgId = claims.orgId;
    store.candidate = { interviewId: claims.interviewId, linkHashPrefix: claims.linkHashPrefix };
    // F8: si la empresa fue suspendida (o la demo venció) después de entrar, la sesión del
    // candidato deja de servir con el mismo mensaje neutro que una sesión vencida.
    const org = await this.db.asOrg(claims.orgId, (tx) =>
      tx.organization.findUnique({
        where: { id: claims.orgId },
        select: { suspendedAt: true, isDemo: true, demoExpiresAt: true },
      }),
    );
    if (!orgOpenForCandidates(org)) {
      store.orgId = undefined;
      store.candidate = undefined;
      throw unauthorized('Invalid or expired session');
    }
    return true;
  }
}

export const CurrentCandidate = createParamDecorator((): CandidateClaims => {
  const store = getTenantStore();
  if (store?.orgId === undefined || store.candidate === undefined) throw unauthorized();
  return { orgId: store.orgId, ...store.candidate };
});

@Controller('v1/candidate')
export class CandidatePortalController {
  constructor(
    private readonly portal: CandidatePortalService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Post('sessions')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateSession')
  async createSession(
    @Body(new ZodValidationPipe(candidateSessionRequestSchema))
    body: z.infer<typeof candidateSessionRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CandidateInterviewView> {
    const session = await this.portal.exchange(body.token);
    setInterviewSessionCookie(res, this.env, session);
    return session.view;
  }

  @Get('interview')
  @UseGuards(CandidateSessionGuard)
  interview(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateInterviewView> {
    return this.portal.view(claims);
  }

  @Post('consent')
  @HttpCode(200)
  @UseGuards(CandidateSessionGuard)
  consent(
    @CurrentCandidate() claims: CandidateClaims,
    @Body(new ZodValidationPipe(consentRequestSchema)) body: ConsentRequest,
  ): Promise<CandidateInterviewView> {
    return this.portal.consent(claims, body);
  }
}
