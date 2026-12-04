import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { loadApiEnv } from './config.js';
import { initSentry } from './observability/sentry.js';

async function bootstrap(): Promise<void> {
  const env = loadApiEnv();
  initSentry({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    service: 'api',
  });
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), {
    // El body parser se registra en configureApp con un límite de tamaño propio.
    bodyParser: false,
    ...(env.NODE_ENV === 'production' ? { logger: ['log', 'warn', 'error'] as const } : {}),
  });
  configureApp(app, env);
  await app.listen(env.API_PORT);
  Logger.log(`api listening on :${String(env.API_PORT)}`, 'Bootstrap');
}

void bootstrap();
