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
  GOOGLE_COOKIES,
  GOOGLE_OAUTH_TTL_SECONDS,
  GOOGLE_PENDING_TTL_SECONDS,
  googleCompleteRequestSchema,
  type ApiEnv,
  type AuthProvidersResponse,
  type GoogleCompleteRequest,
  type GoogleErrorCode,
  type GooglePendingResponse,
  type SessionResponse,
} from '@hiremind/shared';
import type { CookieOptions, Request, Response } from 'express';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { API_ENV } from '../../config.js';
import { readCookie, setSessionCookies } from '../cookies.js';
import { GoogleAuthService } from './google-auth.service.js';

// Las cookies de Google solo viajan a sus propias rutas (vistas por el navegador tras el rewrite).
export const GOOGLE_COOKIE_PATH = '/api/v1/auth/google';
export const REGISTER_GOOGLE_PATH = '/register/google';

const loginError = (code: GoogleErrorCode) => `/login?error=${code}`;

@Controller('v1/auth')
@UseGuards(RateLimitGuard)
export class GoogleAuthController {
  constructor(
    private readonly google: GoogleAuthService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private cookieOptions(maxAgeSeconds?: number): CookieOptions {
    return {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      // Lax: la cookie viaja en la navegación de vuelta desde Google (GET de nivel superior).
      sameSite: 'lax',
      path: GOOGLE_COOKIE_PATH,
      ...(maxAgeSeconds === undefined ? {} : { maxAge: maxAgeSeconds * 1000 }),
    };
  }

  @Get('providers')
  providers(): AuthProvidersResponse {
    return { google: this.google.enabled };
  }

  @Get('google/start')
  @RateLimit('googleStart')
  async start(@Query() query: unknown, @Res() res: Response): Promise<void> {
    const outcome = await this.google.start(query);
    if (outcome.kind === 'error') {
      res.redirect(302, loginError(outcome.code));
      return;
    }
    res.cookie(GOOGLE_COOKIES.oauth, outcome.cookie, this.cookieOptions(GOOGLE_OAUTH_TTL_SECONDS));
    res.redirect(302, outcome.url);
  }

  @Get('google/callback')
  @RateLimit('googleCallback')
  async callback(@Req() req: Request, @Res() res: Response): Promise<void> {
    const oauthCookie = readCookie(req.cookies, GOOGLE_COOKIES.oauth);
    // Un solo uso: la transacción OIDC se descarta pase lo que pase.
    res.clearCookie(GOOGLE_COOKIES.oauth, this.cookieOptions());
    const outcome = await this.google.callback(req.query, oauthCookie);
    switch (outcome.kind) {
      case 'error':
        res.redirect(302, loginError(outcome.code));
        return;
      case 'pending':
        res.cookie(
          GOOGLE_COOKIES.pending,
          outcome.cookie,
          this.cookieOptions(GOOGLE_PENDING_TTL_SECONDS),
        );
        res.redirect(302, REGISTER_GOOGLE_PATH);
        return;
      case 'session':
        setSessionCookies(res, this.env, outcome.issued);
        res.redirect(302, outcome.returnTo);
        return;
    }
  }

  @Get('google/pending')
  @RateLimit('googlePending')
  pending(@Req() req: Request): Promise<GooglePendingResponse> {
    return this.google.pending(readCookie(req.cookies, GOOGLE_COOKIES.pending));
  }

  @Post('google/complete')
  @HttpCode(201)
  @RateLimit('register')
  async complete(
    @Req() req: Request,
    @Body(new ZodValidationPipe(googleCompleteRequestSchema)) body: GoogleCompleteRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    const issued = await this.google.complete(
      readCookie(req.cookies, GOOGLE_COOKIES.pending),
      body,
    );
    res.clearCookie(GOOGLE_COOKIES.pending, this.cookieOptions());
    setSessionCookies(res, this.env, issued);
    return issued.session;
  }
}
