import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  behavioralQuestionRegenerateRequestSchema,
  behavioralQuestionsGenerateRequestSchema,
  type BehavioralQuestionRegenerateResponse,
  type BehavioralQuestionsGenerateResponse,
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
import { BehavioralQuestionsService } from './behavioral-questions.service.js';

type GenerateBody = z.output<typeof behavioralQuestionsGenerateRequestSchema>;
type RegenerateBody = z.output<typeof behavioralQuestionRegenerateRequestSchema>;

/**
 * Reclutador: borrador con IA de las preguntas técnicas cortas de la ronda conductual (la vacante
 * puede no existir todavía). El guard anti-BOLA valida :orgId; el cuerpo se valida en lista blanca.
 */
@Controller('v1/orgs/:orgId/jobs/behavioral-technical-questions')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class BehavioralQuestionsController {
  constructor(private readonly questions: BehavioralQuestionsService) {}

  @Post('generate')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('behavioralQuestions')
  generate(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(behavioralQuestionsGenerateRequestSchema)) body: GenerateBody,
  ): Promise<BehavioralQuestionsGenerateResponse> {
    return this.questions.generate(auth, body.job, body.count);
  }

  @Post('regenerate')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('behavioralQuestions')
  regenerate(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(behavioralQuestionRegenerateRequestSchema)) body: RegenerateBody,
  ): Promise<BehavioralQuestionRegenerateResponse> {
    return this.questions.regenerate(auth, body.job, body.questions, body.index);
  }
}
