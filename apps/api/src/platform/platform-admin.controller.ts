import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  platformAuditQuerySchema,
  platformOrgListQuerySchema,
  platformQuotaUpdateRequestSchema,
  platformSuspendRequestSchema,
  type PlatformAuditList,
  type PlatformAuditQuery,
  type PlatformOrgDetail,
  type PlatformOrgList,
  type PlatformOrgListQuery,
  type PlatformOverview,
  type PlatformQuotaUpdateRequest,
  type PlatformSuspendRequest,
} from '@hiremind/shared';
import { AllowSuspendedOrg, AuthGuard, type AuthContext, CurrentAuth } from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';
import { PlatformAdminService } from './platform-admin.service.js';

/**
 * Panel de super admin (F8). Orden de guards: sesión válida -> re-verificación de isPlatformAdmin
 * en la base (404 si no) -> rate limit por usuario. Sin suplantación ni datos de candidatos.
 */
@Controller('v1/admin')
@UseGuards(AuthGuard, PlatformAdminGuard, RateLimitGuard)
@AllowSuspendedOrg()
export class PlatformAdminController {
  constructor(private readonly admin: PlatformAdminService) {}

  @Get('overview')
  @RateLimit('platformAdmin')
  overview(): Promise<PlatformOverview> {
    return this.admin.overview();
  }

  @Get('orgs')
  @RateLimit('platformAdmin')
  listOrgs(
    @Query(new ZodValidationPipe(platformOrgListQuerySchema)) query: PlatformOrgListQuery,
  ): Promise<PlatformOrgList> {
    return this.admin.listOrgs(query);
  }

  @Get('orgs/:orgId')
  @RateLimit('platformAdmin')
  orgDetail(@Param('orgId', UuidParamPipe) orgId: string): Promise<PlatformOrgDetail> {
    return this.admin.orgDetail(orgId);
  }

  @Patch('orgs/:orgId/quotas')
  @RateLimit('platformAdminWrite')
  updateQuotas(
    @CurrentAuth() auth: AuthContext,
    @Param('orgId', UuidParamPipe) orgId: string,
    @Body(new ZodValidationPipe(platformQuotaUpdateRequestSchema)) body: PlatformQuotaUpdateRequest,
  ): Promise<PlatformOrgDetail> {
    return this.admin.updateQuotas(orgId, auth.userId, body);
  }

  @Post('orgs/:orgId/suspend')
  @HttpCode(200)
  @RateLimit('platformAdminWrite')
  suspend(
    @CurrentAuth() auth: AuthContext,
    @Param('orgId', UuidParamPipe) orgId: string,
    @Body(new ZodValidationPipe(platformSuspendRequestSchema)) body: PlatformSuspendRequest,
  ): Promise<PlatformOrgDetail> {
    return this.admin.suspend(orgId, auth.userId, body.reason);
  }

  @Post('orgs/:orgId/unsuspend')
  @HttpCode(200)
  @RateLimit('platformAdminWrite')
  unsuspend(
    @CurrentAuth() auth: AuthContext,
    @Param('orgId', UuidParamPipe) orgId: string,
    @Body(new ZodValidationPipe(platformSuspendRequestSchema)) body: PlatformSuspendRequest,
  ): Promise<PlatformOrgDetail> {
    return this.admin.unsuspend(orgId, auth.userId, body.reason);
  }

  @Get('audit')
  @RateLimit('platformAdmin')
  audit(
    @Query(new ZodValidationPipe(platformAuditQuerySchema)) query: PlatformAuditQuery,
  ): Promise<PlatformAuditList> {
    return this.admin.audit(query);
  }
}
