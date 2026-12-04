import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  reportShareCreateRequestSchema,
  reportShareViewRequestSchema,
  type ReportShareCreated,
  type ReportShareCreateRequest,
  type ReportShareList,
  type ReportShareViewRequest,
  type SharedReportView,
} from '@hiremind/shared';
import type { Response } from 'express';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  Roles,
  RolesGuard,
} from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ReportShareService } from './report-share.service.js';

/** Reclutador: enlaces de solo lectura del informe (anti-BOLA por :orgId y por fila). */
@Controller('v1/orgs/:orgId/interviews/:interviewId/report/shares')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class ReportShareController {
  constructor(private readonly shares: ReportShareService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit('reportShareCreate')
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
    @Body(new ZodValidationPipe(reportShareCreateRequestSchema)) body: ReportShareCreateRequest,
  ): Promise<ReportShareCreated> {
    return this.shares.create(auth, interviewId, body);
  }

  @Get()
  list(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<ReportShareList> {
    return this.shares.list(interviewId);
  }

  @Delete(':shareId')
  @HttpCode(204)
  async revoke(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
    @Param('shareId', UuidParamPipe) shareId: string,
  ): Promise<void> {
    await this.shares.revoke(auth, interviewId, shareId);
  }
}

/**
 * Vista pública del informe compartido (sin sesión). El token va en el body (no en la URL de la
 * API, que podría quedar en logs). Fuera de buscadores, sin Referer y sin caché.
 */
@Controller('v1/public/report-shares')
export class PublicReportShareController {
  constructor(private readonly shares: ReportShareService) {}

  @Post('view')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('reportShareView')
  view(
    @Body(new ZodValidationPipe(reportShareViewRequestSchema)) body: ReportShareViewRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SharedReportView> {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return this.shares.view(body.token);
  }
}
