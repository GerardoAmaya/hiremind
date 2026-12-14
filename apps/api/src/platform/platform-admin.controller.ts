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
  platformAiSpendQuerySchema,
  platformAuditQuerySchema,
  platformCreateOrgRequestSchema,
  platformInviteRequestSchema,
  platformOrgActivityQuerySchema,
  platformOrgListQuerySchema,
  platformQuotaUpdateRequestSchema,
  platformSuspendRequestSchema,
  platformUserListQuerySchema,
  platformUserSuspendRequestSchema,
  type PlatformAiSpend,
  type PlatformAiSpendQuery,
  type PlatformAuditList,
  type PlatformCreateOrg,
  type PlatformInvite,
  type PlatformAuditQuery,
  type PlatformOrgActivityList,
  type PlatformOrgActivityQuery,
  type PlatformOrgDetail,
  type PlatformOrgList,
  type PlatformOrgListQuery,
  type PlatformOverview,
  type PlatformQuotaUpdateRequest,
  type PlatformSuspendRequest,
  type PlatformUserDetail,
  type PlatformUserList,
  type PlatformUserListQuery,
  type PlatformUserSuspendRequest,
} from '@hiremind/shared';
import { AllowSuspendedOrg, AuthGuard, type AuthContext, CurrentAuth } from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';
import { PlatformAdminService } from './platform-admin.service.js';
import { PlatformInvitationsService } from './platform-invitations.service.js';
import { PlatformUsersService } from './platform-users.service.js';

/**
 * Panel de super admin (F8). Orden de guards: sesión válida -> re-verificación de isPlatformAdmin
 * en la base (404 si no) -> rate limit por usuario. Sin suplantación ni datos de candidatos.
 */
@Controller('v1/admin')
@UseGuards(AuthGuard, PlatformAdminGuard, RateLimitGuard)
@AllowSuspendedOrg()
export class PlatformAdminController {
  constructor(
    private readonly admin: PlatformAdminService,
    private readonly users: PlatformUsersService,
    private readonly orgInvites: PlatformInvitationsService,
  ) {}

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

  @Get('ai-spend')
  @RateLimit('platformAdmin')
  aiSpend(
    @Query(new ZodValidationPipe(platformAiSpendQuerySchema)) query: PlatformAiSpendQuery,
  ): Promise<PlatformAiSpend> {
    return this.admin.aiSpend(query);
  }

  @Post('orgs')
  @HttpCode(201)
  @RateLimit('platformAdminWrite')
  createOrg(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(platformCreateOrgRequestSchema)) body: PlatformCreateOrg,
  ): Promise<PlatformOrgDetail> {
    return this.orgInvites.createOrg(auth.userId, body);
  }

  @Post('orgs/:orgId/invitations')
  @HttpCode(201)
  @RateLimit('platformAdminWrite')
  invite(
    @CurrentAuth() auth: AuthContext,
    @Param('orgId', UuidParamPipe) orgId: string,
    @Body(new ZodValidationPipe(platformInviteRequestSchema)) body: PlatformInvite,
  ): Promise<PlatformOrgDetail> {
    return this.orgInvites.invite(orgId, auth.userId, body);
  }

  @Get('orgs/:orgId')
  @RateLimit('platformAdmin')
  orgDetail(@Param('orgId', UuidParamPipe) orgId: string): Promise<PlatformOrgDetail> {
    return this.admin.orgDetail(orgId);
  }

  @Get('orgs/:orgId/activity')
  @RateLimit('platformAdmin')
  orgActivity(
    @Param('orgId', UuidParamPipe) orgId: string,
    @Query(new ZodValidationPipe(platformOrgActivityQuerySchema)) query: PlatformOrgActivityQuery,
  ): Promise<PlatformOrgActivityList> {
    return this.admin.orgActivity(orgId, query);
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

  // ---------- Personas ----------

  @Get('users')
  @RateLimit('platformAdmin')
  listUsers(
    @Query(new ZodValidationPipe(platformUserListQuerySchema)) query: PlatformUserListQuery,
  ): Promise<PlatformUserList> {
    return this.users.listUsers(query);
  }

  @Get('users/:userId')
  @RateLimit('platformAdmin')
  userDetail(@Param('userId', UuidParamPipe) userId: string): Promise<PlatformUserDetail> {
    return this.users.userDetail(userId);
  }

  @Post('users/:userId/suspend')
  @HttpCode(200)
  @RateLimit('platformAdminWrite')
  suspendUser(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', UuidParamPipe) userId: string,
    @Body(new ZodValidationPipe(platformUserSuspendRequestSchema)) body: PlatformUserSuspendRequest,
  ): Promise<PlatformUserDetail> {
    return this.users.suspend(userId, auth.userId, body.reason);
  }

  @Post('users/:userId/reactivate')
  @HttpCode(200)
  @RateLimit('platformAdminWrite')
  reactivateUser(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', UuidParamPipe) userId: string,
    @Body(new ZodValidationPipe(platformUserSuspendRequestSchema)) body: PlatformUserSuspendRequest,
  ): Promise<PlatformUserDetail> {
    return this.users.reactivate(userId, auth.userId, body.reason);
  }
}
