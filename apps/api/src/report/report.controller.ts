import { Body, Controller, Get, HttpCode, Param, Post, Put, Res, UseGuards } from '@nestjs/common';
import {
  dataDeletionRequestSchema,
  privacySettingsSchema,
  reportAdjustmentRequestSchema,
  type CandidateFeedbackView,
  type DataDeletionRequest,
  type DataDeletionStatus,
  type JobCandidateComparison,
  type JobComparison,
  type PrivacySettings,
  type ReportAdjustmentList,
  type ReportAdjustmentRequest,
  type ReportView,
} from '@hiremind/shared';
import type { Response } from 'express';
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
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { renderReportPdf } from './report-pdf.js';
import { ReportService } from './report.service.js';

/** Reclutador: informe de una entrevista de su empresa (anti-BOLA por :orgId y por fila). */
@Controller('v1/orgs/:orgId/interviews/:interviewId/report')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class ReportController {
  constructor(private readonly reports: ReportService) {}

  @Get()
  view(@Param('interviewId', UuidParamPipe) interviewId: string): Promise<ReportView> {
    return this.reports.view(interviewId);
  }

  @Post('adjustments')
  @HttpCode(200)
  adjust(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
    @Body(new ZodValidationPipe(reportAdjustmentRequestSchema)) body: ReportAdjustmentRequest,
  ): Promise<ReportView> {
    return this.reports.adjust(auth, interviewId, body);
  }

  @Get('adjustments')
  adjustments(
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<ReportAdjustmentList> {
    return this.reports.adjustments(interviewId);
  }

  @Post('regenerate')
  @HttpCode(202)
  @UseGuards(RateLimitGuard)
  @RateLimit('reportRegenerate')
  regenerate(
    @CurrentAuth() auth: AuthContext,
    @Param('interviewId', UuidParamPipe) interviewId: string,
  ): Promise<ReportView> {
    return this.reports.regenerate(auth, interviewId);
  }

  /** PDF generado en el servidor: nombre sin PII (solo el id) y no-store (middleware global). */
  @Get('pdf')
  @UseGuards(RateLimitGuard)
  @RateLimit('reportPdf')
  async pdf(
    @Param('interviewId', UuidParamPipe) interviewId: string,
    @Res() res: Response,
  ): Promise<void> {
    const data = await this.reports.forPdf(interviewId);
    const pdf = await renderReportPdf(data);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="hiremind-report-${interviewId}.pdf"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(pdf.length));
    res.end(pdf);
  }
}

/** Reclutador: comparador de candidatos de una vacante (kanban). */
@Controller('v1/orgs/:orgId/jobs/:jobId/comparison')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class JobComparisonController {
  constructor(private readonly reports: ReportService) {}

  @Get()
  comparison(@Param('jobId', UuidParamPipe) jobId: string): Promise<JobComparison> {
    return this.reports.comparison(jobId);
  }
}

/**
 * Reclutador: comparar candidatos lado a lado (solo informes READY; lee lo ya calculado, sin IA).
 * Otra empresa recibe 404 (la vacante no existe en su contexto RLS).
 */
@Controller('v1/orgs/:orgId/jobs/:jobId/compare')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class JobCompareController {
  constructor(private readonly reports: ReportService) {}

  @Get()
  compare(@Param('jobId', UuidParamPipe) jobId: string): Promise<JobCandidateComparison> {
    return this.reports.compare(jobId);
  }
}

/** Ajustes de privacidad de la empresa: retención y resumen al candidato (PUT solo OWNER). */
@Controller('v1/orgs/:orgId/settings/privacy')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
@Roles('OWNER', 'RECRUITER')
export class PrivacySettingsController {
  constructor(private readonly reports: ReportService) {}

  @Get()
  get(): Promise<PrivacySettings> {
    return this.reports.privacySettings();
  }

  @Put()
  @Roles('OWNER')
  update(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(privacySettingsSchema)) body: PrivacySettings,
  ): Promise<PrivacySettings> {
    return this.reports.updatePrivacySettings(auth, body);
  }
}

/**
 * Candidato (cookie hm_cs): su resumen y "borrar mis datos". La entrevista sale siempre de la
 * sesión, nunca de la URL (anti-BOLA).
 */
@Controller('v1/candidate')
export class CandidateReportController {
  constructor(private readonly reports: ReportService) {}

  @Get('feedback')
  @UseGuards(RateLimitGuard, CandidateSessionGuard)
  @RateLimit('candidateFeedback')
  feedback(@CurrentCandidate() claims: CandidateClaims): Promise<CandidateFeedbackView> {
    return this.reports.candidateFeedback(claims);
  }

  @Get('data-deletion')
  @UseGuards(CandidateSessionGuard)
  deletionStatus(@CurrentCandidate() claims: CandidateClaims): Promise<DataDeletionStatus> {
    return this.reports.dataDeletionStatus(claims);
  }

  @Post('data-deletion')
  @HttpCode(202)
  @UseGuards(RateLimitGuard, CandidateSessionGuard)
  @RateLimit('candidateDataDeletion')
  requestDeletion(
    @CurrentCandidate() claims: CandidateClaims,
    @Body(new ZodValidationPipe(dataDeletionRequestSchema)) body: DataDeletionRequest,
  ): Promise<DataDeletionStatus> {
    return this.reports.requestDataDeletion(claims, body);
  }
}
