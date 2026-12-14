import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { ApiEnv } from '@hiremind/shared';
import { type AiProviderOverrides, aiProviders } from './ai/ai.providers.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { GoogleAuthController } from './auth/google/google-auth.controller.js';
import { GoogleAuthService } from './auth/google/google-auth.service.js';
import { GoogleOidcClient, HttpGoogleOidcClient } from './auth/google/google-oidc.client.js';
import { AuthGuard, OrgAccessGuard, RolesGuard } from './auth/guards.js';
import { PasswordService } from './auth/password.service.js';
import { SessionService } from './auth/session.service.js';
import { TokenService } from './auth/token.service.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { RateLimitGuard } from './common/rate-limit/rate-limit.guard.js';
import { InMemoryRateLimiter, RateLimiter } from './common/rate-limit/rate-limiter.js';
import { API_ENV } from './config.js';
import { DbService } from './db/db.service.js';
import { HealthController } from './health.controller.js';
import {
  InvitationsController,
  OrgInvitationsController,
} from './invitations/invitations.controller.js';
import { InvitationsService } from './invitations/invitations.service.js';
import {
  CandidatePortalController,
  CandidateSessionGuard,
} from './candidate-portal/candidate-portal.controller.js';
import { CandidatePortalService } from './candidate-portal/candidate-portal.service.js';
import { CandidatesController } from './candidates/candidates.controller.js';
import { CandidatesService } from './candidates/candidates.service.js';
import { CvProfileProcessor } from './candidates/cv-profile.processor.js';
import { EmailService, SmtpEmailService } from './email/email.service.js';
import { InterviewsController } from './interviews/interviews.controller.js';
import { InterviewsService } from './interviews/interviews.service.js';
import { JobsController } from './jobs/jobs.controller.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { NotificationsService } from './notifications/notifications.service.js';
import { JobsService } from './jobs/jobs.service.js';
import { PersonasController, PersonasService } from './personas/personas.js';
import {
  BehavioralController,
  CandidateBehavioralController,
  InternalVoiceController,
} from './behavioral/behavioral.controller.js';
import { BehavioralEvalProcessor } from './behavioral/behavioral-eval.processor.js';
import { BehavioralService } from './behavioral/behavioral.service.js';
import { VoiceSessionSweeper } from './behavioral/voice-session-sweeper.js';
import { VoiceTicketService } from './behavioral/voice-ticket.service.js';
import { InternalSignatureGuard } from './internal/internal-signature.js';
import { createJobQueue } from './queue/cloud-tasks.js';
import {
  CloudTasksTokenVerifier,
  GoogleCloudTasksTokenVerifier,
} from './queue/cloud-tasks-oidc.js';
import { JobQueue } from './queue/job-queue.js';
import { CloudTasksGuard, InternalJobsController } from './queue/jobs.controller.js';
import { S3StorageService, StorageService } from './storage/storage.service.js';
import { CandidateChallengeService } from './challenge/candidate-challenge.service.js';
import { CandidateDeliverableService } from './challenge/candidate-deliverable.service.js';
import { CandidateCaseService } from './challenge/case/candidate-case.service.js';
import {
  CandidateCaseController,
  CandidateChallengeController,
  CandidateDeliverableController,
  ChallengeController,
  GitHubSignatureGuard,
  GitHubWebhookController,
  InternalRunnerController,
  RunnerSignatureGuard,
} from './challenge/challenge.controller.js';
import { ChallengeGenerationProcessor } from './challenge/challenge-gen.processor.js';
import { createGitHubGateway, createTestRunner } from './challenge/challenge.providers.js';
import { ChallengeService } from './challenge/challenge.service.js';
import { GradingController, GradingSettingsController } from './grading/grading.controller.js';
import { FixtureGradingAi, GradingAi, ServiceGradingAi } from './grading/grading-ai.js';
import { GradingService } from './grading/grading.service.js';
import { GitHubWebhookService } from './challenge/github-webhook.service.js';
import { GitHubGateway } from './challenge/github/github.gateway.js';
import { TestRunner } from './challenge/runner/test-runner.js';
import { GithubConnectionController } from './challenge/org-repo/github-connection.controller.js';
import { GithubConnectionService } from './challenge/org-repo/github-connection.service.js';
import {
  FakeGitHubUserAuth,
  GitHubUserAuth,
  HttpGitHubUserAuth,
} from './challenge/org-repo/github-user-auth.js';
import { InitialTreeSources } from './challenge/initial-tree.js';
import { JobRepoService } from './challenge/job-repo/job-repo.service.js';
import { OrgRepoSnapshotService } from './challenge/org-repo/org-repo-snapshot.service.js';
import { DefenseAi, FixtureDefenseAi, ServiceDefenseAi } from './defense/defense-ai.js';
import { DefenseBankProcessor } from './defense/defense-bank.processor.js';
import { DefenseEvalProcessor } from './defense/defense-eval.processor.js';
import { CandidateDefenseController, DefenseController } from './defense/defense.controller.js';
import { DefenseService } from './defense/defense.service.js';
import { BehavioralQuestionsController } from './technical-interview/behavioral-questions.controller.js';
import { BehavioralQuestionsService } from './technical-interview/behavioral-questions.service.js';
import {
  FixtureTechnicalAi,
  OrgRoutedTechnicalAi,
  ServiceTechnicalAi,
  TechnicalAi,
} from './technical-interview/technical-ai.js';
import { TechnicalEvalProcessor } from './technical-interview/technical-eval.processor.js';
import {
  CandidateTechnicalController,
  TechnicalController,
} from './technical-interview/technical-interview.controller.js';
import { TechnicalQuestionsController } from './technical-interview/technical-questions.controller.js';
import { TechnicalInterviewService } from './technical-interview/technical-interview.service.js';
import { TechnicalQuestionsService } from './technical-interview/technical-questions.service.js';
import { FixtureReportAi, ReportAi, ServiceReportAi } from './report/report-ai.js';
import {
  CandidateReportController,
  JobComparisonController,
  JobCompareController,
  PrivacySettingsController,
  ReportController,
} from './report/report.controller.js';
import { ReportProcessor } from './report/report.processor.js';
import {
  PublicReportShareController,
  ReportShareController,
} from './report/report-share.controller.js';
import { ReportShareService } from './report/report-share.service.js';
import { ReportService } from './report/report.service.js';
import { RetentionService } from './report/retention.service.js';
import { DemoController } from './demo/demo.controller.js';
import { DemoSweepService } from './demo/demo-sweep.service.js';
import { DemoService } from './demo/demo.service.js';
import { TurnstileVerifier } from './demo/turnstile.js';
import { OrgAiSpendController } from './platform/org-ai-spend.controller.js';
import { PlatformAdminController } from './platform/platform-admin.controller.js';
import { PlatformAdminGuard } from './platform/platform-admin.guard.js';
import { PlatformAdminService } from './platform/platform-admin.service.js';
import { PlatformDbService } from './platform/platform-db.service.js';
import { PlatformInvitationsService } from './platform/platform-invitations.service.js';
import { PlatformUsersService } from './platform/platform-users.service.js';
import { OrgRoutedDefenseAi, OrgRoutedGradingAi, OrgRoutedReportAi } from './demo/demo-routing.js';
import { OrgPolicyService } from './platform/org-policy.service.js';
import { ApplicationsService } from './careers/applications.service.js';
import { CareersMetricsService } from './careers/careers-metrics.service.js';
import { CareersProfileService } from './careers/careers-profile.service.js';
import { CareersPublicService } from './careers/careers-public.service.js';
import { CareersSweepService } from './careers/careers-sweep.service.js';
import {
  ApplicationsController,
  CareersPublicController,
  CareersSettingsController,
  CareersSitemapController,
} from './careers/careers.controller.js';
import {
  CandidateAccountController,
  CandidateApplyController,
} from './candidate-account/candidate-account.controller.js';
import { CandidateAccountGuard } from './candidate-account/candidate-account.guard.js';
import { CandidateAccountService } from './candidate-account/candidate-account.service.js';
import { CandidateApplyService } from './candidate-account/candidate-apply.service.js';
import { CandidateAuthController } from './candidate-account/candidate-auth.controller.js';
import { CandidateAuthService } from './candidate-account/candidate-auth.service.js';
import { CandidateSessionService } from './candidate-account/candidate-session.service.js';
import { GuestApplicationLinkService } from './candidate-account/guest-application-link.service.js';
import {
  GOOGLE_PHOTO_FETCH,
  GooglePhotoFetcher,
  type FetchLike,
} from './candidate-account/google-photo.js';

export interface AppModuleOverrides extends AiProviderOverrides {
  /** Permite inyectar otro limitador (Redis en F8, o uno sin límites en tests). */
  rateLimiter?: RateLimiter;
  /** Almacenamiento, correo y cola: en memoria en los tests. */
  storage?: StorageService;
  email?: EmailService;
  jobQueue?: JobQueue;
  /** Cliente OIDC de Google: un doble sin red en los tests. */
  googleOidc?: GoogleOidcClient;
  /** Verificador del token OIDC de Cloud Tasks: un doble sin red en los tests. */
  cloudTasksVerifier?: CloudTasksTokenVerifier;
  /** F4: GitHub App y runner de tests ocultos (dobles en memoria en los tests). */
  github?: GitHubGateway;
  testRunner?: TestRunner;
  /** F4.6: canje OAuth de la instalación de la empresa (doble sin red en los tests). */
  githubUserAuth?: GitHubUserAuth;
  /** F8: verificador de Turnstile de la demo (doble sin red en los tests). */
  turnstile?: TurnstileVerifier;
  /** fetch de "Usar mi foto de Google" (uno falso, sin red, en los tests). */
  googlePhotoFetch?: FetchLike;
}

/** fetch nativo para "Usar mi foto de Google" (la URL ya pasó la lista blanca). */
const nativeFetch: FetchLike = (input, init) => fetch(input, init);

/** OAuth real de la App si está configurada; si no, un doble (la función queda desactivada). */
function createGitHubUserAuth(env: ApiEnv): GitHubUserAuth {
  if (env.GITHUB_APP_CLIENT_ID !== undefined && env.GITHUB_APP_CLIENT_SECRET !== undefined) {
    return new HttpGitHubUserAuth({
      clientId: env.GITHUB_APP_CLIENT_ID,
      clientSecret: env.GITHUB_APP_CLIENT_SECRET,
    });
  }
  return new FakeGitHubUserAuth();
}

@Module({})
export class AppModule {
  static register(env: ApiEnv, overrides: AppModuleOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        GoogleAuthController,
        OrgInvitationsController,
        InvitationsController,
        PersonasController,
        JobsController,
        NotificationsController,
        CandidatesController,
        InterviewsController,
        CandidatePortalController,
        CandidateBehavioralController,
        InternalVoiceController,
        BehavioralController,
        InternalJobsController,
        ChallengeController,
        CandidateChallengeController,
        CandidateDeliverableController,
        CandidateCaseController,
        InternalRunnerController,
        GitHubWebhookController,
        GithubConnectionController,
        GradingController,
        GradingSettingsController,
        CandidateDefenseController,
        DefenseController,
        CandidateTechnicalController,
        TechnicalController,
        TechnicalQuestionsController,
        BehavioralQuestionsController,
        ReportController,
        JobComparisonController,
        JobCompareController,
        PrivacySettingsController,
        CandidateReportController,
        ReportShareController,
        PublicReportShareController,
        DemoController,
        PlatformAdminController,
        OrgAiSpendController,
        CareersPublicController,
        ApplicationsController,
        CareersSettingsController,
        CareersSitemapController,
        // Cuentas de candidato (reino propio).
        CandidateAuthController,
        CandidateAccountController,
        CandidateApplyController,
      ],
      providers: [
        { provide: API_ENV, useValue: env },
        { provide: RateLimiter, useValue: overrides.rateLimiter ?? new InMemoryRateLimiter() },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        DbService,
        OrgPolicyService,
        PasswordService,
        TokenService,
        SessionService,
        AuthService,
        InvitationsService,
        GoogleAuthService,
        overrides.googleOidc
          ? { provide: GoogleOidcClient, useValue: overrides.googleOidc }
          : { provide: GoogleOidcClient, useClass: HttpGoogleOidcClient },
        AuthGuard,
        OrgAccessGuard,
        RolesGuard,
        RateLimitGuard,
        overrides.storage
          ? { provide: StorageService, useValue: overrides.storage }
          : { provide: StorageService, useClass: S3StorageService },
        overrides.email
          ? { provide: EmailService, useValue: overrides.email }
          : { provide: EmailService, useClass: SmtpEmailService },
        // Cloud Tasks con CLOUD_TASKS_QUEUE (producción); si no, la cola en el proceso.
        { provide: JobQueue, useValue: overrides.jobQueue ?? createJobQueue(env) },
        overrides.cloudTasksVerifier
          ? { provide: CloudTasksTokenVerifier, useValue: overrides.cloudTasksVerifier }
          : { provide: CloudTasksTokenVerifier, useClass: GoogleCloudTasksTokenVerifier },
        CloudTasksGuard,
        ...aiProviders(overrides),
        PersonasService,
        JobsService,
        NotificationsService,
        CandidatesService,
        CvProfileProcessor,
        InterviewsService,
        CandidatePortalService,
        CandidateSessionGuard,
        VoiceTicketService,
        InternalSignatureGuard,
        BehavioralEvalProcessor,
        BehavioralService,
        // F4 · Motor de retos.
        { provide: GitHubGateway, useValue: overrides.github ?? createGitHubGateway(env) },
        {
          provide: TestRunner,
          inject: [GitHubGateway],
          useFactory: (github: GitHubGateway) =>
            overrides.testRunner ?? createTestRunner(env, github),
        },
        {
          provide: GitHubUserAuth,
          useValue: overrides.githubUserAuth ?? createGitHubUserAuth(env),
        },
        GithubConnectionService,
        OrgRepoSnapshotService,
        InitialTreeSources,
        JobRepoService,
        ChallengeGenerationProcessor,
        ChallengeService,
        CandidateChallengeService,
        CandidateDeliverableService,
        CandidateCaseService,
        GitHubWebhookService,
        RunnerSignatureGuard,
        GitHubSignatureGuard,
        VoiceSessionSweeper,
        // F5 · Calificación. IA real (cuota, tope y AiCall) o, en local, salidas de demo sin IA.
        // F8: con IA real, la empresa demo igual usa la implementación fixture (OrgRoutedGradingAi).
        ServiceGradingAi,
        FixtureGradingAi,
        {
          provide: GradingAi,
          useClass:
            env.GRADING_AI_SOURCE === 'fixture' && env.NODE_ENV !== 'production'
              ? FixtureGradingAi
              : OrgRoutedGradingAi,
        },
        GradingService,
        // F6 · Defensa. IA real (cuota, tope y AiCall) o, en local, bancos y evaluaciones de demo.
        // F8: con IA real, la empresa demo igual usa la implementación fixture (OrgRoutedDefenseAi).
        ServiceDefenseAi,
        FixtureDefenseAi,
        {
          provide: DefenseAi,
          useClass:
            env.DEFENSE_AI_SOURCE === 'fixture' && env.NODE_ENV !== 'production'
              ? FixtureDefenseAi
              : OrgRoutedDefenseAi,
        },
        DefenseBankProcessor,
        DefenseEvalProcessor,
        DefenseService,
        // Modo TECHNICAL_INTERVIEW. IA real (cuota, tope y AiCall) o, en local, preguntas y
        // evaluaciones de demo sin IA; la empresa demo siempre usa la de fixture.
        ServiceTechnicalAi,
        FixtureTechnicalAi,
        OrgRoutedTechnicalAi,
        {
          provide: TechnicalAi,
          useExisting:
            env.TECHNICAL_AI_SOURCE === 'fixture' && env.NODE_ENV !== 'production'
              ? FixtureTechnicalAi
              : OrgRoutedTechnicalAi,
        },
        TechnicalQuestionsService,
        BehavioralQuestionsService,
        TechnicalInterviewService,
        TechnicalEvalProcessor,
        // F7 · Informe. IA real (cuota, tope y AiCall) o, en local, narrativas de demo sin IA.
        // F8: con IA real, la empresa demo igual usa la implementación fixture (OrgRoutedReportAi).
        ServiceReportAi,
        FixtureReportAi,
        {
          provide: ReportAi,
          useClass:
            env.REPORT_AI_SOURCE === 'fixture' && env.NODE_ENV !== 'production'
              ? FixtureReportAi
              : OrgRoutedReportAi,
        },
        ReportProcessor,
        ReportService,
        ReportShareService,
        RetentionService,
        // F8 · Demo pública efímera y su barrido.
        { provide: TurnstileVerifier, useValue: overrides.turnstile ?? new TurnstileVerifier() },
        DemoService,
        DemoSweepService,
        // F8 · Panel de la plataforma (rol de base propio; apagado sin PLATFORM_DATABASE_URL).
        PlatformDbService,
        PlatformAdminGuard,
        PlatformAdminService,
        PlatformUsersService,
        PlatformInvitationsService,
        // Careers · página pública de empleos y aplicaciones.
        CareersPublicService,
        ApplicationsService,
        CareersSweepService,
        CareersProfileService,
        CareersMetricsService,
        // Cuentas de candidato · reino de autenticación propio y "Aplicar con mi perfil".
        CandidateSessionService,
        CandidateAuthService,
        CandidateAccountGuard,
        CandidateAccountService,
        CandidateApplyService,
        GuestApplicationLinkService,
        {
          provide: GOOGLE_PHOTO_FETCH,
          useValue: overrides.googlePhotoFetch ?? nativeFetch,
        },
        GooglePhotoFetcher,
      ],
    };
  }
}
