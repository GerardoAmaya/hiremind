import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  type PipeTransform,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  CV_MAX_BYTES,
  candidateAccountApplySchema,
  candidateAccountDeleteRequestSchema,
  candidateApplicationListQuerySchema,
  candidateProfileInputSchema,
  orgSlugParamSchema,
  type ApiEnv,
  type CandidateAccountApplied,
  type CandidateAccountApply,
  type CandidateAccountDeleteRequest,
  type CandidateAccountProfile,
  type CandidateApplication,
  type CandidateApplicationListQuery,
  type CandidateCvUrl,
  type CandidateDataExport,
  type CandidateInterviewSession,
  type CandidateInvitationResent,
  CANDIDATE_INTERVIEW_PATH,
  type CandidateProfileInput,
  type CandidateProfileProposal,
  type Page,
} from '@hiremind/shared';
import type { Request, Response } from 'express';
import { assertPdf } from '../candidates/pdf.js';
import { ApiError, badRequest, notFound } from '../common/api-error.js';
import { clientIp, clientIpOptions } from '../common/client-ip.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import {
  clearInterviewSessionCookie,
  setInterviewSessionCookie,
} from '../candidate-portal/candidate-portal.controller.js';
import { CandidateAccountGuard, CurrentCandidateAccount } from './candidate-account.guard.js';
import { CandidateAccountService } from './candidate-account.service.js';
import { CandidateApplyService } from './candidate-apply.service.js';
import { clearCandidateSessionCookies } from './candidate-cookies.js';

interface UploadedCv {
  mimetype: string;
  buffer: Buffer;
}

/** Un solo archivo `cv` de hasta CV_MAX_BYTES (413 al pasar) y ningún otro campo. */
const cvUpload = FileInterceptor('cv', {
  limits: { fileSize: CV_MAX_BYTES, files: 1, fields: 0, parts: 1, headerPairs: 20 },
});

/** Misma validación que el formulario público: Content-Type Y magic bytes, 5 MB. */
function requirePdf(file: UploadedCv | undefined): Uint8Array {
  if (file === undefined) throw badRequest('A CV file is required');
  if (file.mimetype !== 'application/pdf') {
    throw new ApiError(415, 'bad_request', 'The CV must be a PDF file');
  }
  assertPdf(file.buffer);
  return file.buffer;
}

class OrgSlugPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    const parsed = orgSlugParamSchema.safeParse(value);
    if (!parsed.success) throw notFound();
    return parsed.data;
  }
}

/**
 * Cuenta de candidato: SOLO con la cookie hm_ca (CandidateAccountGuard). El id de la cuenta sale
 * del JWT verificado; ninguna ruta recibe un id de cuenta del cliente (anti-BOLA por diseño).
 */
@Controller('v1/candidate-account')
@UseGuards(CandidateAccountGuard, RateLimitGuard)
export class CandidateAccountController {
  constructor(
    private readonly accounts: CandidateAccountService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Get('profile')
  @RateLimit('candidateAccount')
  profile(@CurrentCandidateAccount() accountId: string): Promise<CandidateAccountProfile> {
    return this.accounts.profile(accountId);
  }

  @Put('profile')
  @RateLimit('candidateAccount')
  updateProfile(
    @CurrentCandidateAccount() accountId: string,
    @Body(new ZodValidationPipe(candidateProfileInputSchema)) body: CandidateProfileInput,
  ): Promise<CandidateAccountProfile> {
    return this.accounts.updateProfile(accountId, body);
  }

  // El guard y el límite corren antes del interceptor: nadie sin sesión o excedido sube bytes.
  @Post('cv')
  @HttpCode(200)
  @RateLimit('candidateCvUpload')
  @UseInterceptors(cvUpload)
  replaceCv(
    @CurrentCandidateAccount() accountId: string,
    @UploadedFile() file: UploadedCv | undefined,
  ): Promise<CandidateAccountProfile> {
    return this.accounts.replaceCv(accountId, requirePdf(file));
  }

  @Get('cv/url')
  @RateLimit('candidateAccount')
  cvUrl(@CurrentCandidateAccount() accountId: string): Promise<CandidateCvUrl> {
    return this.accounts.cvUrl(accountId);
  }

  @Post('import')
  @HttpCode(200)
  @RateLimit('candidateImport')
  @UseInterceptors(cvUpload)
  importFromCv(
    @CurrentCandidateAccount() accountId: string,
    @UploadedFile() file: UploadedCv | undefined,
  ): Promise<CandidateProfileProposal> {
    return this.accounts.importFromCv(accountId, requirePdf(file));
  }

  @Get('applications')
  @RateLimit('candidateAccount')
  applications(
    @CurrentCandidateAccount() accountId: string,
    @Query(new ZodValidationPipe(candidateApplicationListQuerySchema))
    query: CandidateApplicationListQuery,
  ): Promise<Page<CandidateApplication>> {
    return this.accounts.applicationsPage(accountId, query);
  }

  @Post('applications/:applicationId/delete-data')
  @HttpCode(202)
  @RateLimit('candidateDelete')
  async deleteDataAt(
    @CurrentCandidateAccount() accountId: string,
    @Param('applicationId', UuidParamPipe) applicationId: string,
  ): Promise<{ status: 'deletion_scheduled' }> {
    await this.accounts.deleteDataAt(accountId, applicationId);
    return { status: 'deletion_scheduled' };
  }

  @Post('applications/:applicationId/resend-invitation')
  @HttpCode(202)
  @RateLimit('candidateResendInvitation')
  async resendInvitation(
    @CurrentCandidateAccount() accountId: string,
    @Param('applicationId', UuidParamPipe) applicationId: string,
  ): Promise<CandidateInvitationResent> {
    await this.accounts.resendInvitation(accountId, applicationId);
    return { status: 'sent' };
  }

  /**
   * "Ir a la entrevista": fija la cookie de entrevista hm_cs (Path=/api/v1/candidate, la misma del
   * link del correo; no choca con hm_ca ni hm_cah) y responde la ruta del área de entrevista. POST
   * con el Origin propio (CSRF), solo con la cookie hm_ca y con límite por cuenta.
   */
  @Post('applications/:applicationId/interview-session')
  @HttpCode(200)
  @RateLimit('candidateInterviewSession')
  async openInterview(
    @CurrentCandidateAccount() accountId: string,
    @Param('applicationId', UuidParamPipe) applicationId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CandidateInterviewSession> {
    const session = await this.accounts.openInterview(accountId, applicationId);
    setInterviewSessionCookie(res, this.env, session);
    return { status: 'ready', url: CANDIDATE_INTERVIEW_PATH };
  }

  @Get('export')
  @RateLimit('candidateExport')
  @Header('Content-Disposition', 'attachment; filename="hiremind-candidate-data.json"')
  exportData(@CurrentCandidateAccount() accountId: string): Promise<CandidateDataExport> {
    return this.accounts.exportData(accountId);
  }

  @Post('delete')
  @HttpCode(204)
  @RateLimit('candidateDelete')
  async deleteAccount(
    @CurrentCandidateAccount() accountId: string,
    @Body(new ZodValidationPipe(candidateAccountDeleteRequestSchema))
    body: CandidateAccountDeleteRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.accounts.deleteAccount(accountId, body.confirmEmail);
    clearCandidateSessionCookies(res, this.env);
    clearInterviewSessionCookie(res, this.env);
  }
}

/** "Aplicar con mi perfil" en la página pública (cookie hm_ca; Turnstile y límites siguen). */
@Controller('v1/careers')
export class CandidateApplyController {
  constructor(
    private readonly applyService: CandidateApplyService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Post(':orgSlug/jobs/:jobId/applications/account')
  @HttpCode(201)
  @UseGuards(CandidateAccountGuard, RateLimitGuard)
  @RateLimit('careersApply')
  apply(
    @CurrentCandidateAccount() accountId: string,
    @Param('orgSlug', OrgSlugPipe) slug: string,
    @Param('jobId', UuidParamPipe) jobId: string,
    @Body(new ZodValidationPipe(candidateAccountApplySchema)) body: CandidateAccountApply,
    @Req() req: Request,
  ): Promise<CandidateAccountApplied> {
    return this.applyService.apply(
      accountId,
      slug,
      jobId,
      body,
      clientIp(req, clientIpOptions(this.env)),
    );
  }
}
