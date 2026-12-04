import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import type {
  SignedUrl,
  TechnicalInterviewCandidateStatus,
  TechnicalRoundDetail,
  VoiceTicketResponse,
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
import { TechnicalInterviewService } from './technical-interview.service.js';

/**
 * Candidato (cookie hm_cs): estado de su entrevista técnica y ticket de voz. La entrevista sale
 * siempre de la sesión del candidato, nunca de la URL (anti-BOLA). Nunca expone las preguntas.
 */
@Controller('v1/candidate')
export class CandidateTechnicalController {
  constructor(private readonly technical: TechnicalInterviewService) {}

  @Get('technical-interview')
  @UseGuards(CandidateSessionGuard)
  status(@CurrentCandidate() claims: CandidateClaims): Promise<TechnicalInterviewCandidateStatus> {
    return this.technical.candidateStatus(claims);
  }

  @Post('rounds/technical/ticket')
  @HttpCode(200)
  @UseGuards(RateLimitGuard, CandidateSessionGuard)
  @RateLimit('voiceTicket')
  ticket(@CurrentCandidate() claims: CandidateClaims): Promise<VoiceTicketResponse> {
    return this.technical.issueTicket(claims);
  }
}

/** Reclutador: ronda técnica de una entrevista de su empresa (RLS + filtro por empresa). */
@Controller('v1/orgs/:orgId/interviews/:interviewId/technical')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class TechnicalController {
  constructor(private readonly technical: TechnicalInterviewService) {}

  @Get()
  detail(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<TechnicalRoundDetail> {
    return this.technical.detail(interviewId);
  }

  @Get('recording')
  recording(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<SignedUrl> {
    return this.technical.recordingUrl(auth, interviewId);
  }
}
