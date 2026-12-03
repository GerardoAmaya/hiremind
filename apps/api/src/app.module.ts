import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { ApiEnv } from '@hiremind/shared';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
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

export interface AppModuleOverrides {
  /** Permite inyectar otro limitador (Redis en F8, o uno sin límites en tests). */
  rateLimiter?: RateLimiter;
}

@Module({})
export class AppModule {
  static register(env: ApiEnv, overrides: AppModuleOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        OrgInvitationsController,
        InvitationsController,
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
        AuthGuard,
        OrgAccessGuard,
        RolesGuard,
        RateLimitGuard,
      ],
    };
  }
}
