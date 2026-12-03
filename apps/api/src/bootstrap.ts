import type { ApiEnv } from '@hiremind/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { noStore, originCheck, tenantContext } from './common/middleware.js';

/** Pipeline HTTP común a main.ts y a los tests e2e: lo que se prueba es lo que se despliega. */
export function configureApp(app: NestExpressApplication, env: ApiEnv): void {
  // Solo se confía en X-Forwarded-For si hay proxies conocidos delante (Vercel, Cloud Run).
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(helmet());
  // CORS solo para orígenes propios, nunca '*'.
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.use(cookieParser());
  app.use(originCheck(env.CORS_ORIGINS));
  app.use(noStore);
  app.use(tenantContext);
  app.useBodyParser('json', { limit: '32kb' });
  app.enableShutdownHooks();
}
