import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { loadVoiceEnv } from './config.js';
import { initSentry } from './observability/sentry.js';

async function bootstrap(): Promise<void> {
  const env = loadVoiceEnv();
  initSentry({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    service: 'voice',
  });
  const app = await NestFactory.create(AppModule.register(env), {
    // F8: el gateway no recibe cuerpos HTTP (solo /health y el upgrade a WebSocket).
    bodyParser: false,
    ...(env.NODE_ENV === 'production' ? { logger: ['log', 'warn', 'error'] as const } : {}),
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"] },
      },
    }),
  );
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.enableShutdownHooks();
  await app.listen(env.VOICE_PORT);
  Logger.log(`voice gateway listening on :${env.VOICE_PORT}`, 'Bootstrap');
}

void bootstrap();
