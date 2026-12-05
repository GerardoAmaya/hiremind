import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  CANDIDATE_ACCOUNT_COOKIES,
  CANDIDATE_OAUTH_TTL_SECONDS,
  candidateMagicLinkRequestSchema,
  candidateMagicLinkVerifySchema,
  candidateTokenRequestSchema,
  type ApiEnv,
  type CandidateAuthErrorCode,
  type CandidateMagicLinkPreview,
  type CandidateMagicLinkRequest,
  type CandidateMagicLinkSent,
  type CandidateMagicLinkVerify,
  type CandidateProviders,
  type CandidateSession,
  type CandidateTokenRequest,
  type CandidateVerified,
} from '@hiremind/shared';
import type { CookieOptions, Request, Response } from 'express';
import { readCookie } from '../auth/cookies.js';
import { clearInterviewSessionCookie } from '../candidate-portal/candidate-portal.controller.js';
import { badRequest, unauthorized } from '../common/api-error.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import { CandidateAccountGuard, CurrentCandidateAccount } from './candidate-account.guard.js';
import { CandidateAuthService } from './candidate-auth.service.js';
import {
  CANDIDATE_GOOGLE_COOKIE_PATH,
  candidateCookieBase,
  clearCandidateSessionCookies,
  setCandidateSessionCookies,
} from './candidate-cookies.js';

const signInError = (code: CandidateAuthErrorCode) => `/candidate/sign-in?error=${code}`;

/** Entrada y sesión del reino de candidatos (sin contraseñas). */
@Controller('v1/candidate-auth')
@UseGuards(RateLimitGuard)
export class CandidateAuthController {
  constructor(
    private readonly auth: CandidateAuthService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private oauthCookie(maxAgeSeconds?: number): CookieOptions {
    return {
      ...candidateCookieBase(this.env),
      path: CANDIDATE_GOOGLE_COOKIE_PATH,
      ...(maxAgeSeconds === undefined ? {} : { maxAge: maxAgeSeconds * 1000 }),
    };
  }

  @Get('providers')
  providers(): CandidateProviders {
    return { google: this.auth.googleEnabled };
  }

  @Post('magic-link')
  @HttpCode(202)
  @RateLimit('candidateMagicLink')
  async magicLink(
    @Body(new ZodValidationPipe(candidateMagicLinkRequestSchema)) body: CandidateMagicLinkRequest,
  ): Promise<CandidateMagicLinkSent> {
    await this.auth.requestMagicLink(body);
    return { status: 'sent' };
  }

  /** A qué correo entra el link (enmascarado), sin consumirlo: se muestra antes de confirmar. */
  @Post('magic-link/preview')
  @HttpCode(200)
  @RateLimit('candidateMagicLinkPreview')
  async preview(
    @Body(new ZodValidationPipe(candidateTokenRequestSchema)) body: CandidateTokenRequest,
  ): Promise<CandidateMagicLinkPreview> {
    const preview = await this.auth.previewMagicLink(body.token);
    if (preview === null) throw badRequest('Invalid or expired link');
    return preview;
  }

  @Post('magic-link/verify')
  @HttpCode(200)
  @RateLimit('candidateMagicLinkVerify')
  async verify(
    @Body(new ZodValidationPipe(candidateMagicLinkVerifySchema)) body: CandidateMagicLinkVerify,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CandidateVerified> {
    const outcome = await this.auth.verifyMagicLink(body.token, body.consentVersion);
    if (outcome === 'consent_required') {
      throw badRequest('Accept the candidate account policy to create your account');
    }
    if (outcome === null) throw badRequest('Invalid or expired link');
    setCandidateSessionCookies(res, this.env, outcome.issued);
    return { ...outcome.issued.session, returnTo: outcome.returnTo };
  }

  @Post('refresh')
  @HttpCode(200)
  @RateLimit('candidateRefresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CandidateSession> {
    const outcome = await this.auth.refresh(
      readCookie(req.cookies, CANDIDATE_ACCOUNT_COOKIES.refresh),
    );
    if (outcome.kind !== 'ok') {
      clearCandidateSessionCookies(res, this.env);
      throw unauthorized(outcome.kind === 'reused' ? 'Session revoked' : 'Invalid session');
    }
    setCandidateSessionCookies(res, this.env, outcome.issued);
    return outcome.issued.session;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(readCookie(req.cookies, CANDIDATE_ACCOUNT_COOKIES.refresh));
    clearCandidateSessionCookies(res, this.env);
    // Salir también cierra la entrevista abierta en este navegador (equipos compartidos).
    clearInterviewSessionCookie(res, this.env);
  }

  @Get('me')
  @UseGuards(CandidateAccountGuard)
  me(@CurrentCandidateAccount() accountId: string): Promise<CandidateSession> {
    return this.auth.me(accountId);
  }

  @Get('google/start')
  @RateLimit('candidateGoogleStart')
  async googleStart(@Query() query: unknown, @Res() res: Response): Promise<void> {
    const outcome = await this.auth.googleStart(query);
    if (outcome.kind === 'error') {
      res.redirect(302, signInError(outcome.code));
      return;
    }
    res.cookie(
      CANDIDATE_ACCOUNT_COOKIES.oauth,
      outcome.cookie,
      this.oauthCookie(CANDIDATE_OAUTH_TTL_SECONDS),
    );
    res.redirect(302, outcome.url);
  }

  @Get('google/callback')
  @RateLimit('candidateGoogleCallback')
  async googleCallback(@Req() req: Request, @Res() res: Response): Promise<void> {
    const cookie = readCookie(req.cookies, CANDIDATE_ACCOUNT_COOKIES.oauth);
    // Un solo uso: la transacción OIDC se descarta pase lo que pase.
    res.clearCookie(CANDIDATE_ACCOUNT_COOKIES.oauth, this.oauthCookie());
    const outcome = await this.auth.googleCallback(req.query, cookie);
    if (outcome.kind === 'error') {
      res.redirect(302, signInError(outcome.code));
      return;
    }
    setCandidateSessionCookies(res, this.env, outcome.issued);
    res.redirect(302, outcome.returnTo);
  }
}
