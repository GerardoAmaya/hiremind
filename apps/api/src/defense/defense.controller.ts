import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import type {
  DefenseBankView,
  DefenseCandidateStatus,
  DefenseRoundDetail,
  DefenseSnapshot,
  SignedUrl,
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
import { DefenseService } from './defense.service.js';

/**
 * Candidato (cookie hm_cs): estado de su defensa, ticket de voz y snapshot de solo lectura. La
 * entrevista sale siempre de la sesión del candidato, nunca de la URL (anti-BOLA). El snapshot
 * sale con Cache-Control: no-store (middleware global).
 */
@Controller('v1/candidate')
export class CandidateDefenseController {
  constructor(private readonly defense: DefenseService) {}

  @Get('defense')
  @UseGuards(CandidateSessionGuard)
  status(@CurrentCandidate() claims: CandidateClaims): Promise<DefenseCandidateStatus> {
    return this.defense.candidateStatus(claims);
  }

  @Post('rounds/defense/ticket')
  @HttpCode(200)
  @UseGuards(RateLimitGuard, CandidateSessionGuard)
  @RateLimit('voiceTicket')
  ticket(@CurrentCandidate() claims: CandidateClaims): Promise<VoiceTicketResponse> {
    return this.defense.issueTicket(claims);
  }

  @Get('defense/snapshot')
  @UseGuards(RateLimitGuard, CandidateSessionGuard)
  @RateLimit('defenseSnapshot')
  snapshot(@CurrentCandidate() claims: CandidateClaims): Promise<DefenseSnapshot> {
    return this.defense.snapshot(claims);
  }
}

/** Reclutador: banco de preguntas y ronda de defensa de una entrevista de su empresa. */
@Controller('v1/orgs/:orgId/interviews/:interviewId/defense')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class DefenseController {
  constructor(private readonly defense: DefenseService) {}

  @Get()
  detail(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<DefenseRoundDetail> {
    return this.defense.detail(interviewId);
  }

  @Get('bank')
  bank(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<DefenseBankView> {
    return this.defense.bankView(interviewId);
  }

  @Post('bank/regenerate')
  @HttpCode(202)
  @UseGuards(RateLimitGuard)
  @RateLimit('defenseBankRegenerate')
  regenerate(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<DefenseBankView> {
    return this.defense.regenerate(auth, interviewId);
  }

  @Get('recording')
  recording(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<SignedUrl> {
    return this.defense.recordingUrl(auth, interviewId);
  }
}
