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
import { JobsService } from './jobs/jobs.service.js';
import { PersonasController, PersonasService } from './personas/personas.js';
import { InMemoryJobQueue, JobQueue } from './queue/job-queue.js';
import { S3StorageService, StorageService } from './storage/storage.service.js';

export interface AppModuleOverrides extends AiProviderOverrides {
  /** Permite inyectar otro limitador (Redis en F8, o uno sin límites en tests). */
  rateLimiter?: RateLimiter;
  /** Almacenamiento, correo y cola: en memoria en los tests. */
  storage?: StorageService;
  email?: EmailService;
  jobQueue?: JobQueue;
  /** Cliente OIDC de Google: un doble sin red en los tests. */
  googleOidc?: GoogleOidcClient;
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
        CandidatesController,
        InterviewsController,
        CandidatePortalController,
      ],
      providers: [
        { provide: API_ENV, useValue: env },
        { provide: RateLimiter, useValue: overrides.rateLimiter ?? new InMemoryRateLimiter() },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        DbService,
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
        { provide: JobQueue, useValue: overrides.jobQueue ?? new InMemoryJobQueue() },
        ...aiProviders(overrides),
        PersonasService,
        JobsService,
        CandidatesService,
        CvProfileProcessor,
        InterviewsService,
        CandidatePortalService,
        CandidateSessionGuard,
      ],
    };
  }
}
