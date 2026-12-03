import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import {
  jobDraftRequestSchema,
  jobInputSchema,
  jobPatchSchema,
  type Job,
  type JobDraft,
  type JobDraftRequest,
  type JobInput,
  type JobPatch,
} from '@hiremind/shared';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  RolesGuard,
} from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { JobsService } from './jobs.service.js';

// OWNER y RECRUITER (sin @Roles): ambos gestionan vacantes. El guard anti-BOLA valida :orgId.
@Controller('v1/orgs/:orgId/jobs')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post('draft')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('jobDraft')
  draft(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(jobDraftRequestSchema)) body: JobDraftRequest,
  ): Promise<JobDraft> {
    return this.jobs.draft(auth, body);
  }

  @Get()
  list(): Promise<{ items: Job[] }> {
    return this.jobs.list();
  }

  @Post()
  @HttpCode(201)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(jobInputSchema)) body: JobInput,
  ): Promise<Job> {
    return this.jobs.create(auth, body);
  }

  @Get(':jobId')
  get(@Param('jobId', UuidParamPipe) jobId: string): Promise<Job> {
    return this.jobs.get(jobId);
  }

  @Patch(':jobId')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('jobId', UuidParamPipe) jobId: string,
    @Body(new ZodValidationPipe(jobPatchSchema)) body: JobPatch,
  ): Promise<Job> {
    return this.jobs.update(auth, jobId, body);
  }
}
