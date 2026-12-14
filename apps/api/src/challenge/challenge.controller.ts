import {
  Body,
  type CanActivate,
  Controller,
  type ExecutionContext,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  CASE_EVIDENCE_MAX_BYTES,
  challengeGenerateRequestSchema,
  githubUsernameRequestSchema,
  INTERNAL_SIGNATURE_HEADER,
  runnerResultSchema,
  vacancyFileQuerySchema,
  type ApiEnv,
  type CandidateCase,
  type CandidateChallenge,
  type CandidateDeliverable,
  type CaseEvidenceView,
  type ChallengeDetailWithRoles,
  type RunnerResult,
  type SignedUrl,
} from '@hiremind/shared';
import { verifyBodySignature } from '@hiremind/shared/node';
import type { z } from 'zod';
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
import { badRequest, unauthorized } from '../common/api-error.js';
import { parseOrBadRequest } from '../common/zod-validation.pipe.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import type { RawBodyRequest } from '../internal/internal-signature.js';
import { CandidateChallengeService } from './candidate-challenge.service.js';
import { CandidateDeliverableService } from './candidate-deliverable.service.js';
import { CandidateCaseService } from './case/candidate-case.service.js';
import { ChallengeService } from './challenge.service.js';
import {
  GitHubWebhookService,
  parseDeliveryHeader,
  parseEventHeader,
  verifyGitHubSignature,
} from './github-webhook.service.js';

/** Reclutador: reto de una vacante de su empresa (anti-BOLA por :orgId y por fila). */
@Controller('v1/orgs/:orgId/jobs/:jobId/challenge')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class ChallengeController {
  constructor(private readonly challenges: ChallengeService) {}

  @Get()
  detail(@Param('jobId', UuidParamPipe) jobId: string): Promise<ChallengeDetailWithRoles> {
    return this.challenges.detail(jobId);
  }

  @Post('generate')
  @HttpCode(202)
  @UseGuards(RateLimitGuard)
  @RateLimit('challengeGenerate')
  generate(
    @CurrentAuth() auth: AuthContext,
    @Param('jobId', UuidParamPipe) jobId: string,
    // F4.6: cuerpo opcional (sin cuerpo = plantilla builtin de la vacante), en lista blanca.
    @Body() body: unknown,
  ): Promise<ChallengeDetailWithRoles> {
    const isEmpty =
      body === undefined ||
      body === null ||
      (typeof body === 'object' && Object.keys(body).length === 0);
    const request = parseOrBadRequest(challengeGenerateRequestSchema, isEmpty ? {} : body);
    return this.challenges.generate(auth, jobId, request);
  }

  @Post('publish')
  @HttpCode(200)
  publish(
    @CurrentAuth() auth: AuthContext,
    @Param('jobId', UuidParamPipe) jobId: string,
  ): Promise<ChallengeDetailWithRoles> {
    return this.challenges.publish(auth, jobId);
  }

  /** Reintenta crear o actualizar el repo de la vacante en la organización de la empresa. */
  @Post('repository/retry')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('challengeGenerate')
  retryRepository(@CurrentAuth() auth: AuthContext, @Param('jobId', UuidParamPipe) jobId: string) {
    return this.challenges.retryVacancyRepo(auth, jobId);
  }

  /** Visor de solo lectura: archivos del árbol inicial del repo de la vacante (copia guardada). */
  @Get('repository/files')
  repositoryFiles(@CurrentAuth() auth: AuthContext, @Param('jobId', UuidParamPipe) jobId: string) {
    return this.challenges.vacancyFiles(auth, jobId);
  }

  @Get('repository/file')
  repositoryFile(
    @CurrentAuth() auth: AuthContext,
    @Param('jobId', UuidParamPipe) jobId: string,
    @Query(new ZodValidationPipe(vacancyFileQuerySchema)) query: { path: string },
  ) {
    return this.challenges.vacancyFile(auth, jobId, query.path);
  }

  /** F4.5b: URL firmada corta del Excel del caso (ACCOUNTING o AUDIT). */
  @Get('workbook')
  workbook(@Param('jobId', UuidParamPipe) jobId: string): Promise<SignedUrl> {
    return this.challenges.workbookUrl(jobId);
  }
}

/**
 * Candidato (cookie hm_cs), retos DELIVERABLE (F4.5): solo el entregable de su propia entrevista.
 * El cuerpo llega con su propio parser (DELIVERABLE_MAX_BYTES, ver bootstrap.ts).
 */
@Controller('v1/candidate/deliverable')
@UseGuards(CandidateSessionGuard)
export class CandidateDeliverableController {
  constructor(private readonly deliverables: CandidateDeliverableService) {}

  @Get()
  view(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateDeliverable> {
    return this.deliverables.view(claims);
  }

  @Post('start')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateChallengeStart')
  start(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateDeliverable> {
    return this.deliverables.start(claims);
  }

  @Put('draft')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateDeliverableDraft')
  draft(
    @CurrentCandidate() claims: CandidateClaims,
    // El esquema depende de la plantilla del reto (PRODUCT o HR): lo aplica el servicio.
    @Body() body: unknown,
  ): Promise<{ savedAt: string }> {
    return this.deliverables.saveDraft(claims, body);
  }

  @Post('submit')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateChallengeStart')
  submit(
    @CurrentCandidate() claims: CandidateClaims,
    @Body() body: unknown,
  ): Promise<CandidateDeliverable> {
    return this.deliverables.submit(claims, body);
  }
}

/** Lo único que se usa del archivo que entrega multer (en memoria, con límite de tamaño). */
interface UploadedWorkbook {
  fieldname: string;
  originalname: string;
  size: number;
  buffer: Buffer;
}

/**
 * Multipart con límites duros: multer corta el stream al pasar CASE_EVIDENCE_MAX_BYTES (413). El
 * tipo real se verifica después (extensión, magic bytes, estructura del zip y macros).
 */
const workbookUpload = FileInterceptor('workbook', {
  limits: {
    fileSize: CASE_EVIDENCE_MAX_BYTES,
    files: 1,
    fields: 2,
    fieldSize: 1024,
    parts: 3,
    headerPairs: 20,
  },
});

/**
 * Candidato (cookie hm_cs), retos CASE (F4.5b, ACCOUNTING y AUDIT): solo el caso de su propia
 * entrevista. Las respuestas llegan con su propio parser JSON (DELIVERABLE_MAX_BYTES).
 */
@Controller('v1/candidate/case')
@UseGuards(CandidateSessionGuard)
export class CandidateCaseController {
  constructor(private readonly cases: CandidateCaseService) {}

  @Get()
  view(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateCase> {
    return this.cases.view(claims);
  }

  @Post('start')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateChallengeStart')
  start(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateCase> {
    return this.cases.start(claims);
  }

  @Get('workbook')
  @UseGuards(RateLimitGuard)
  @RateLimit('caseWorkbookUrl')
  workbook(@CurrentCandidate() claims: CandidateClaims): Promise<SignedUrl> {
    return this.cases.workbookUrl(claims);
  }

  @Put('draft')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateDeliverableDraft')
  draft(
    @CurrentCandidate() claims: CandidateClaims,
    // El esquema depende de la plantilla (ACCOUNTING o AUDIT): lo aplica el servicio.
    @Body() body: unknown,
  ): Promise<{ savedAt: string }> {
    return this.cases.saveDraft(claims, body);
  }

  // Los guards (sesión, límite) corren antes del interceptor: nadie sin sesión sube bytes.
  @Post('evidence')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateCaseEvidence')
  @UseInterceptors(workbookUpload)
  evidence(
    @CurrentCandidate() claims: CandidateClaims,
    @UploadedFile() file: UploadedWorkbook | undefined,
  ): Promise<CaseEvidenceView> {
    if (file === undefined) throw badRequest('A workbook file is required');
    return this.cases.uploadEvidence(claims, file);
  }

  @Post('submit')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateChallengeStart')
  submit(
    @CurrentCandidate() claims: CandidateClaims,
    @Body() body: unknown,
  ): Promise<CandidateCase> {
    return this.cases.submit(claims, body);
  }
}

/** Candidato (cookie hm_cs): solo su propia entrevista. */
@Controller('v1/candidate/challenge')
@UseGuards(CandidateSessionGuard)
export class CandidateChallengeController {
  constructor(private readonly challenges: CandidateChallengeService) {}

  @Get()
  view(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateChallenge> {
    return this.challenges.view(claims);
  }

  @Post('github')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateGithub')
  github(
    @CurrentCandidate() claims: CandidateClaims,
    @Body(new ZodValidationPipe(githubUsernameRequestSchema))
    body: z.infer<typeof githubUsernameRequestSchema>,
  ): Promise<CandidateChallenge> {
    return this.challenges.registerGithub(claims, body.username);
  }

  @Post('start')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateChallengeStart')
  start(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateChallenge> {
    return this.challenges.start(claims);
  }

  @Post('submit')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('candidateChallengeStart')
  submit(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateChallenge> {
    return this.challenges.submit(claims);
  }
}

/**
 * Resultados del runner: firma HMAC (`x-hm-signature`, mismo formato que las rutas internas)
 * con RUNNER_SHARED_SECRET sobre el cuerpo crudo. Sin secreto configurado, nada pasa.
 */
@Injectable()
export class RunnerSignatureGuard implements CanActivate {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RawBodyRequest>();
    const header = req.headers[INTERNAL_SIGNATURE_HEADER];
    const secret = this.env.RUNNER_SHARED_SECRET;
    const raw = req.rawBody;
    if (
      secret === undefined ||
      raw === undefined ||
      Array.isArray(header) ||
      header === undefined ||
      header.length > 200 ||
      !verifyBodySignature(secret, raw.toString('utf8'), header)
    ) {
      throw unauthorized('Invalid signature');
    }
    return true;
  }
}

@Controller('internal/v1/runner')
@UseGuards(RateLimitGuard, RunnerSignatureGuard)
export class InternalRunnerController {
  constructor(private readonly challenges: ChallengeService) {}

  @Post('runs/:runId/result')
  @HttpCode(202)
  @RateLimit('runnerCallback')
  async result(
    @Param('runId', UuidParamPipe) runId: string,
    @Body(new ZodValidationPipe(runnerResultSchema)) body: RunnerResult,
  ): Promise<void> {
    await this.challenges.applyRunnerResult(runId, body);
  }
}

/**
 * Firma del webhook de GitHub sobre el cuerpo crudo (antes de mirar el JSON). Sin
 * GITHUB_WEBHOOK_SECRET, todo se rechaza.
 */
@Injectable()
export class GitHubSignatureGuard implements CanActivate {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RawBodyRequest>();
    const header = req.headers['x-hub-signature-256'];
    const raw = req.rawBody ?? Buffer.alloc(0);
    const value = Array.isArray(header) ? undefined : header;
    if (!verifyGitHubSignature(this.env.GITHUB_WEBHOOK_SECRET, raw, value)) {
      throw unauthorized('Invalid signature');
    }
    return true;
  }
}

@Controller('v1/webhooks')
export class GitHubWebhookController {
  constructor(private readonly webhooks: GitHubWebhookService) {}

  @Post('github')
  @HttpCode(204)
  @UseGuards(RateLimitGuard, GitHubSignatureGuard)
  @RateLimit('githubWebhook')
  async github(@Req() req: RawBodyRequest): Promise<void> {
    // Hora de recepción tomada antes de cualquier consulta: es la fuente anti-trampa.
    const receivedAt = new Date();
    const event = parseEventHeader(single(req.headers['x-github-event']));
    const delivery = parseDeliveryHeader(single(req.headers['x-github-delivery']));
    if (event === null || delivery === null) throw badRequest('Missing GitHub headers');
    await this.webhooks.handle(event, delivery, req.body, receivedAt);
  }
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? undefined : value;
}
