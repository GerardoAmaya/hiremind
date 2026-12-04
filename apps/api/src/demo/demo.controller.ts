import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  demoStartRequestSchema,
  type ApiEnv,
  type DemoLiveRoundLink,
  type DemoSessionInfo,
  type DemoStartRequest,
  type DemoStartResponse,
} from '@hiremind/shared';
import type { Request, Response } from 'express';
import { setSessionCookies } from '../auth/cookies.js';
import { AuthGuard, type AuthContext, CurrentAuth, Roles, RolesGuard } from '../auth/guards.js';
import { clientIp, clientIpOptions } from '../common/client-ip.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import { DemoService } from './demo.service.js';

/**
 * Demo pública (F8). `start` no pide sesión (rate limit por IP + cupo diario persistido por IP y
 * global + Turnstile opcional); las demás rutas son de la sesión de la demo (OWNER) y responden
 * 404 en una empresa real.
 */
@Controller('v1/demo')
export class DemoController {
  constructor(
    private readonly demo: DemoService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Post('start')
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit('demoStart')
  async start(
    @Body(new ZodValidationPipe(demoStartRequestSchema)) body: DemoStartRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DemoStartResponse> {
    const started = await this.demo.start(body, clientIp(req, clientIpOptions(this.env)));
    setSessionCookies(res, this.env, started.issued);
    return {
      session: started.issued.session,
      demo: started.demo,
      liveRoundLink: started.liveRoundLink,
    };
  }

  @Get('session')
  @UseGuards(AuthGuard, RolesGuard, RateLimitGuard)
  @Roles('OWNER')
  @RateLimit('demoSession')
  session(@CurrentAuth() auth: AuthContext): Promise<DemoSessionInfo> {
    return this.demo.session(auth.orgId);
  }

  @Post('live-round/link')
  @HttpCode(200)
  @UseGuards(AuthGuard, RolesGuard, RateLimitGuard)
  @Roles('OWNER')
  @RateLimit('demoLiveLink')
  liveRoundLink(@CurrentAuth() auth: AuthContext): Promise<DemoLiveRoundLink> {
    return this.demo.rotateLiveRoundLink(auth.orgId);
  }
}
