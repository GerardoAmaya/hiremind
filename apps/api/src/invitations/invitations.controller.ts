import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  acceptInvitationRequestSchema,
  createInvitationRequestSchema,
  type AcceptInvitationRequest,
  type ApiEnv,
  type CreateInvitationRequest,
  type InvitationPreview,
  type InvitationResponse,
  type SessionResponse,
} from '@hiremind/shared';
import type { Response } from 'express';
import { setSessionCookies } from '../auth/cookies.js';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  Roles,
  RolesGuard,
} from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { InvitationsService } from './invitations.service.js';

/**
 * Respuesta de creación. El token viaja por correo; fuera de producción también se devuelve en
 * `devOnlyToken` para probar el flujo sin abrir Mailpit. En producción nunca sale de la API.
 */
export type CreateInvitationResult = InvitationResponse;

@Controller('v1/orgs/:orgId/invitations')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class OrgInvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly policy: OrgPolicyService,
  ) {}

  @Post()
  @HttpCode(201)
  @Roles('OWNER')
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createInvitationRequestSchema)) body: CreateInvitationRequest,
  ): Promise<CreateInvitationResult> {
    // F8: desde una demo no se invita a nadie (sería un correo a una persona real).
    await this.policy.assertNotDemo(auth.orgId);
    const { invitation, token } = await this.invitations.create(auth, body);
    return this.env.NODE_ENV === 'production' ? invitation : { ...invitation, devOnlyToken: token };
  }
}

@Controller('v1/invitations')
@UseGuards(RateLimitGuard)
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Post('accept')
  @HttpCode(200)
  @RateLimit('invitationAccept')
  async accept(
    @Body(new ZodValidationPipe(acceptInvitationRequestSchema)) body: AcceptInvitationRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    const issued = await this.invitations.accept(body);
    setSessionCookies(res, this.env, issued);
    return issued.session;
  }

  @Get(':token')
  @RateLimit('invitationPreview')
  preview(@Param('token') token: string): Promise<InvitationPreview> {
    return this.invitations.preview(token);
  }
}
