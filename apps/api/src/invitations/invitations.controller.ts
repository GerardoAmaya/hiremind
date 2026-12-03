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
import { InvitationsService } from './invitations.service.js';

/**
 * Respuesta de creación. Mientras no haya correo (F2), fuera de producción se devuelve el token
 * en `devOnlyToken` para poder probar el flujo en local. En producción nunca sale de la API.
 */
export type CreateInvitationResult = InvitationResponse & { devOnlyToken?: string };

@Controller('v1/orgs/:orgId/invitations')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class OrgInvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Post()
  @HttpCode(201)
  @Roles('OWNER')
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createInvitationRequestSchema)) body: CreateInvitationRequest,
  ): Promise<CreateInvitationResult> {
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
