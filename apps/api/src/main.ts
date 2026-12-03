import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { loadApiEnv } from './config.js';

async function bootstrap(): Promise<void> {
  const env = loadApiEnv();
  const app = await NestFactory.create(
    AppModule.register(env),
    env.NODE_ENV === 'production' ? { logger: ['log', 'warn', 'error'] } : {},
  );
  app.use(helmet());
  // CORS solo para orígenes propios, nunca '*'.
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.enableShutdownHooks();
  await app.listen(env.API_PORT);
  Logger.log(`api listening on :${env.API_PORT}`, 'Bootstrap');
}

void bootstrap();
