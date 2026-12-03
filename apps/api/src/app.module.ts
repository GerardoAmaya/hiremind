import { Module, type DynamicModule } from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { API_ENV } from './config.js';
import { HealthController } from './health.controller.js';

@Module({})
export class AppModule {
  static register(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [{ provide: API_ENV, useValue: env }],
    };
  }
}
