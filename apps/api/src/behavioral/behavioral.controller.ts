import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import {
  voiceCompleteRequestSchema,
  voiceRedeemRequestSchema,
  type BehavioralRoundDetail,
  type SignedUrl,
  type VoiceCompleteRequest,
  type VoiceRedeemRequest,
  type VoiceRedeemResponse,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  Roles,
  RolesGuard,
} from '../auth/guards.js';
import type { CandidateClaims } from '../auth/token.service.js';
import {
  CandidateSessionGuard,
  CurrentCandidate,
} from '../candidate-portal/candidate-portal.controller.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { InternalSignatureGuard } from '../internal/internal-signature.js';
import { BehavioralService } from './behavioral.service.js';

/** Candidato (cookie hm_cs): ticket de voz de un solo uso para abrir el gateway. */
@Controller('v1/candidate/rounds/behavioral')
export class CandidateBehavioralController {
  constructor(private readonly behavioral: BehavioralService) {}

  @Post('ticket')
  @HttpCode(200)
  @UseGuards(RateLimitGuard, CandidateSessionGuard)
  @RateLimit('voiceTicket')
  ticket(@CurrentCandidate() claims: CandidateClaims): Promise<VoiceTicketResponse> {
    return this.behavioral.issueTicket(claims);
  }
}

/**
 * Gateway de voz -> API. El límite por IP va antes que la firma (frena la fuerza bruta); la firma
 * HMAC cubre el cuerpo crudo, así que se verifica antes de validar el JSON con Zod.
 */
@Controller('internal/v1/voice')
@UseGuards(RateLimitGuard, InternalSignatureGuard)
export class InternalVoiceController {
  constructor(private readonly behavioral: BehavioralService) {}

  @Post('redeem')
  @HttpCode(200)
  @RateLimit('internalVoice')
  redeem(
    @Body(new ZodValidationPipe(voiceRedeemRequestSchema)) body: VoiceRedeemRequest,
  ): Promise<VoiceRedeemResponse> {
    return this.behavioral.redeem(body.ticket);
  }

  @Post('sessions/:voiceSessionId/complete')
  @HttpCode(202)
  @RateLimit('internalVoice')
  async complete(
    @Param('voiceSessionId', UuidParamPipe) voiceSessionId: string,
    @Body(new ZodValidationPipe(voiceCompleteRequestSchema)) body: VoiceCompleteRequest,
  ): Promise<void> {
    await this.behavioral.complete(voiceSessionId, body);
  }
}

/** Reclutador: lectura de la ronda conductual de una entrevista de su empresa. */
@Controller('v1/orgs/:orgId/interviews/:interviewId/behavioral')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class BehavioralController {
  constructor(private readonly behavioral: BehavioralService) {}

  @Get()
  detail(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<BehavioralRoundDetail> {
    return this.behavioral.detail(interviewId);
  }

  @Get('recording')
  recording(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<SignedUrl> {
    return this.behavioral.recordingUrl(auth, interviewId);
  }

  @Post('evaluate')
  @HttpCode(202)
  @Roles('OWNER')
  async evaluate(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<void> {
    await this.behavioral.reevaluate(auth, interviewId);
  }
}
