import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { loadVoiceEnv } from './config.js';

async function bootstrap(): Promise<void> {
  const env = loadVoiceEnv();
  const app = await NestFactory.create(
    AppModule.register(env),
    env.NODE_ENV === 'production' ? { logger: ['log', 'warn', 'error'] } : {},
  );
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.enableShutdownHooks();
  await app.listen(env.VOICE_PORT);
  Logger.log(`voice gateway listening on :${env.VOICE_PORT}`, 'Bootstrap');
}

void bootstrap();
