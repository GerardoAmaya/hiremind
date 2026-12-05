import { CAREERS_EVENT_MAX_BYTES, DELIVERABLE_MAX_BYTES, type ApiEnv } from '@hiremind/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import express, { type Request } from 'express';
import helmet from 'helmet';
import {
  isInternalPath,
  isWebhookPath,
  noStore,
  originCheck,
  tenantContext,
} from './common/middleware.js';
import type { RawBodyRequest } from './internal/internal-signature.js';

/**
 * Las rutas internas del gateway de voz llevan la transcripción completa de una sesión: tienen su
 * propio límite y guardan el cuerpo crudo para verificar la firma HMAC byte a byte.
 */
export const INTERNAL_VOICE_PATH = '/internal/v1/voice';
export const INTERNAL_VOICE_BODY_LIMIT = '2mb';
/**
 * F4: resultados del runner (hasta 200 tests + cola de logs) y webhook de GitHub (pushes). F5: un
 * GRADE de QA trae los tests del candidato por cada variante y las señales estáticas.
 */
export const INTERNAL_RUNNER_PATH = '/internal/v1/runner';
export const INTERNAL_RUNNER_BODY_LIMIT = '1mb';
export const GITHUB_WEBHOOK_PATH = '/v1/webhooks/github';
export const GITHUB_WEBHOOK_BODY_LIMIT = '1mb';
/** F4.5: entregable del candidato (borrador y entrega), con su tope propio. */
export const CANDIDATE_DELIVERABLE_PATH = '/v1/candidate/deliverable';
/** F4.5b: respuestas del CASE (borrador y entrega), mismo tope; la evidencia va por multipart. */
export const CANDIDATE_CASE_PATH = '/v1/candidate/case';
/**
 * Beacon de métricas de careers (público, sin sesión, el más llamado): un objeto de dos campos.
 * Tope propio muy por debajo del general para no leer ni parsear 32 KB antes de que Zod lo rechace.
 */
export const CAREERS_EVENTS_PATH = /^\/v1\/careers\/[^/]+\/events\/?$/;

/** Parser JSON que guarda el cuerpo crudo para verificar la firma HMAC byte a byte. */
function rawJson(limit: string) {
  return express.json({
    limit,
    // Cualquier content-type: GitHub puede enviar application/json y el runner también.
    type: () => true,
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = Buffer.from(buf);
    },
  });
}

/** Pipeline HTTP común a main.ts y a los tests e2e: lo que se prueba es lo que se despliega. */
export function configureApp(app: NestExpressApplication, env: ApiEnv): void {
  // Como mucho un salto de confianza (el front end de Cloud Run). El salto de Vercel no se
  // deduce de X-Forwarded-For: se verifica con EDGE_PROXY_SECRET en common/client-ip.ts, que es
  // donde se calcula la IP del cliente (req.ip no se usa para limitar).
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  // F8: la API solo responde JSON (y PDFs como descarga): CSP que no permite cargar nada, ni
  // embeberla en un frame. Helmet agrega HSTS, nosniff, Referrer-Policy y el resto.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  // CORS solo para orígenes propios, nunca '*'. Las rutas internas (servidor a servidor) no
  // exponen CORS a ningún origen.
  app.enableCors((req: Request, callback) => {
    callback(
      null,
      isInternalPath(req.originalUrl) || isWebhookPath(req.originalUrl)
        ? { origin: false }
        : { origin: env.CORS_ORIGINS, credentials: true },
    );
  });
  app.use(cookieParser());
  app.use(originCheck(env.CORS_ORIGINS));
  app.use(noStore);
  app.use(tenantContext);
  // Va antes del parser general: body-parser no vuelve a leer un cuerpo ya parseado.
  app.use(
    INTERNAL_VOICE_PATH,
    express.json({
      limit: INTERNAL_VOICE_BODY_LIMIT,
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(INTERNAL_RUNNER_PATH, rawJson(INTERNAL_RUNNER_BODY_LIMIT));
  app.use(GITHUB_WEBHOOK_PATH, rawJson(GITHUB_WEBHOOK_BODY_LIMIT));
  // Más grande que el tope general (32 KB) pero acotado: un cuerpo mayor responde 413.
  app.use(CANDIDATE_DELIVERABLE_PATH, express.json({ limit: DELIVERABLE_MAX_BYTES }));
  app.use(CANDIDATE_CASE_PATH, express.json({ limit: DELIVERABLE_MAX_BYTES }));
  // Más chico que el general: un cuerpo mayor responde 413.
  app.use(CAREERS_EVENTS_PATH, express.json({ limit: CAREERS_EVENT_MAX_BYTES }));
  app.useBodyParser('json', { limit: '32kb' });
  app.enableShutdownHooks();
}
