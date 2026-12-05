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
  jobDraftRequestSchema,
  jobInputSchema,
  jobListQuerySchema,
  jobPatchSchema,
  type Job,
  type JobDraft,
  type JobDraftRequest,
  type JobInput,
  type JobListQuery,
  type JobPatch,
  type JobSummary,
  type Page,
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
import { ApiError } from '../common/api-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { JobsService } from './jobs.service.js';

/**
 * Alta de vacante: un cuerpo mal formado es 400; uno bien formado cuya categoría/plantilla no se
 * admite, o en modo TECHNICAL_INTERVIEW sin 5 a 8 preguntas (refinamientos de jobInputSchema), es
 * 422, como en el PATCH.
 */
class JobInputPipe extends ZodValidationPipe<typeof jobInputSchema> {
  constructor() {
    super(jobInputSchema);
  }

  override transform(value: unknown): JobInput {
    const result = jobInputSchema.safeParse(value);
    if (
      !result.success &&
      result.error.issues.every(
        (issue) =>
          issue.code === 'custom' &&
          (issue.path[0] === 'category' ||
            issue.path[0] === 'template' ||
            issue.path[0] === 'technicalInterviewQuestions'),
      )
    ) {
      throw new ApiError(
        422,
        'validation_failed',
        'The job category, template or technical questions are not allowed',
      );
    }
    return super.transform(value);
  }
}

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
  list(@Query(new ZodValidationPipe(jobListQuerySchema)) query: JobListQuery): Promise<Page<Job>> {
    return this.jobs.list(query);
  }

  // Antes de ':jobId' para que "summary" no se tome como id.
  @Get('summary')
  summary(): Promise<JobSummary> {
    return this.jobs.summary();
  }

  @Post()
  @HttpCode(201)
  create(@CurrentAuth() auth: AuthContext, @Body(new JobInputPipe()) body: JobInput): Promise<Job> {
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
