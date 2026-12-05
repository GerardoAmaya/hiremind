import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  interviewDecisionInputSchema,
  interviewInputSchema,
  interviewListQuerySchema,
  type ApiEnv,
  type Interview,
  type InterviewDecision,
  type InterviewDetail,
  type InterviewInput,
  type InterviewListQuery,
  type InterviewSummary,
  type Page,
} from '@hiremind/shared';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  RolesGuard,
} from '../auth/guards.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import { type IssuedInterview, InterviewsService } from './interviews.service.js';

@Controller('v1/orgs/:orgId/interviews')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class InterviewsController {
  constructor(
    private readonly interviews: InterviewsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /**
   * Fuera de producción el link vuelve en la respuesta para probar sin correo; en producción solo
   * en una empresa demo (F8: allí el correo nunca sale y todo es ficticio).
   */
  private withDevLink(issued: IssuedInterview): Interview {
    return this.env.NODE_ENV === 'production' && !issued.demo
      ? issued.interview
      : { ...issued.interview, devOnlyMagicLink: issued.magicLink };
  }

  @Get()
  list(
    @Query(new ZodValidationPipe(interviewListQuerySchema)) query: InterviewListQuery,
  ): Promise<Page<Interview>> {
    return this.interviews.list(query);
  }

  // Antes de ':interviewId' para que "summary" no se tome como id.
  @Get('summary')
  summary(): Promise<InterviewSummary> {
    return this.interviews.summary();
  }

  /** Cualquier miembro (como la lista); la empresa sale del guard, nunca del cliente. */
  @Get(':interviewId')
  get(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<InterviewDetail> {
    return this.interviews.get(interviewId);
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(interviewInputSchema)) body: InterviewInput,
  ): Promise<Interview> {
    return this.withDevLink(await this.interviews.create(auth, body));
  }

  @Post(':interviewId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<Interview> {
    return this.interviews.cancel(auth, interviewId);
  }

  /** Decisión de contratación (descartar, avanzar, contratar o deshacer). OWNER y RECRUITER. */
  @Post(':interviewId/decision')
  @HttpCode(200)
  decide(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
    @Body(new ZodValidationPipe(interviewDecisionInputSchema)) body: InterviewDecision,
  ): Promise<Interview> {
    return this.interviews.decide(auth, interviewId, body);
  }

  @Post(':interviewId/resend')
  @HttpCode(200)
  async resend(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<Interview> {
    return this.withDevLink(await this.interviews.resend(auth, interviewId));
  }
}
