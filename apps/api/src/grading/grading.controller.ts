import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  gradeEventsQuerySchema,
  gradingSettingsSchema,
  type GradeProgress,
  type GradeView,
  type GradingSettings,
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
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { GradingService } from './grading.service.js';

/**
 * Reclutador: calificación de una entrevista de su empresa (anti-BOLA: OrgAccessGuard por :orgId y
 * el contexto de empresa en cada consulta, más RLS). Ninguna ruta del candidato la expone.
 */
@Controller('v1/orgs/:orgId/interviews/:interviewId/grade')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class GradingController {
  constructor(private readonly grading: GradingService) {}

  @Get()
  view(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<GradeView> {
    return this.grading.view(interviewId);
  }

  @Post('retry')
  @HttpCode(202)
  @UseGuards(RateLimitGuard)
  @RateLimit('gradeRetry')
  retry(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<GradeView> {
    return this.grading.retry(auth, interviewId);
  }

  @Get('events')
  @UseGuards(RateLimitGuard)
  @RateLimit('gradeEvents')
  events(
    @Param('interviewId', UuidParamPipe) interviewId: string,
    @Query(new ZodValidationPipe(gradeEventsQuerySchema))
    query: z.infer<typeof gradeEventsQuerySchema>,
  ): Promise<GradeProgress> {
    return this.grading.progress(interviewId, query.after);
  }
}

/** Ajustes de calificación de la empresa (publicar el review como PR). Cambiarlos: solo OWNER. */
@Controller('v1/orgs/:orgId/settings/grading')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class GradingSettingsController {
  constructor(
    private readonly grading: GradingService,
    private readonly policy: OrgPolicyService,
  ) {}

  @Get()
  get(): Promise<GradingSettings> {
    return this.grading.settings();
  }

  @Put()
  @Roles('OWNER')
  async update(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(gradingSettingsSchema)) body: GradingSettings,
  ): Promise<GradingSettings> {
    // F8: publicar el review como PR toca GitHub: apagado en una demo.
    await this.policy.assertNotDemo(auth.orgId);
    return this.grading.updateSettings(auth, body);
  }
}
