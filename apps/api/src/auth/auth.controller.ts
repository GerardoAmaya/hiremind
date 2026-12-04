import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  AUTH_COOKIES,
  loginRequestSchema,
  registerRequestSchema,
  type ApiEnv,
  type LoginRequest,
  type RegisterRequest,
  type SessionResponse,
} from '@hiremind/shared';
import type { Request, Response } from 'express';
import { unauthorized } from '../common/api-error.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import { AuthService } from './auth.service.js';
import { clearSessionCookies, readCookie, setSessionCookies } from './cookies.js';
import { AllowSuspendedOrg, AuthGuard, type AuthContext, CurrentAuth } from './guards.js';

@Controller('v1/auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Post('register')
  @HttpCode(201)
  @RateLimit('register')
  async register(
    @Body(new ZodValidationPipe(registerRequestSchema)) body: RegisterRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    const issued = await this.auth.register(body);
    setSessionCookies(res, this.env, issued);
    return issued.session;
  }

  @Post('login')
  @HttpCode(200)
  @RateLimit('login')
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    const issued = await this.auth.login(body);
    setSessionCookies(res, this.env, issued);
    return issued.session;
  }

  @Post('refresh')
  @HttpCode(200)
  @RateLimit('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    const outcome = await this.auth.refresh(readCookie(req.cookies, AUTH_COOKIES.refresh));
    if (outcome.kind !== 'ok') {
      clearSessionCookies(res, this.env);
      throw unauthorized(outcome.kind === 'reused' ? 'Session revoked' : 'Invalid session');
    }
    setSessionCookies(res, this.env, outcome.issued);
    return outcome.issued.session;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(readCookie(req.cookies, AUTH_COOKIES.refresh));
    clearSessionCookies(res, this.env);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  @AllowSuspendedOrg()
  me(@CurrentAuth() auth: AuthContext): Promise<SessionResponse> {
    return this.auth.me(auth.userId, auth.orgId);
  }
}
