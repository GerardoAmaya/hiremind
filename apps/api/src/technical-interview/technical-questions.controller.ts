import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  technicalQuestionRegenerateRequestSchema,
  technicalQuestionsGenerateRequestSchema,
  type TechnicalQuestionRegenerateResponse,
  type TechnicalQuestionsGenerateResponse,
} from '@hiremind/shared';
import type { z } from 'zod';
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
import { TechnicalQuestionsService } from './technical-questions.service.js';

type GenerateBody = z.output<typeof technicalQuestionsGenerateRequestSchema>;
type RegenerateBody = z.output<typeof technicalQuestionRegenerateRequestSchema>;

/**
 * Reclutador: asistente de preguntas de la vacante (IA, la vacante puede no existir todavía). El
 * guard anti-BOLA valida :orgId; el cuerpo se valida en lista blanca (strict).
 */
@Controller('v1/orgs/:orgId/jobs/technical-questions')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class TechnicalQuestionsController {
  constructor(private readonly questions: TechnicalQuestionsService) {}

  @Post('generate')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('technicalQuestions')
  generate(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(technicalQuestionsGenerateRequestSchema)) body: GenerateBody,
  ): Promise<TechnicalQuestionsGenerateResponse> {
    return this.questions.generate(auth, body.job, body.count);
  }

  @Post('regenerate')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('technicalQuestions')
  regenerate(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(technicalQuestionRegenerateRequestSchema)) body: RegenerateBody,
  ): Promise<TechnicalQuestionRegenerateResponse> {
    return this.questions.regenerate(
      auth,
      body.job,
      body.questions.map((q) => q.text),
      body.index,
    );
  }
}
