import * as Sentry from '@sentry/node';
import { scrubBreadcrumb, scrubEvent } from '@hiremind/shared';

export interface SentryOptions {
  /** Sin DSN, Sentry no se inicia (local, tests, o si no se configuró la capa gratuita). */
  dsn: string | undefined;
  environment: string;
  release: string | undefined;
  service: 'api' | 'voice';
}

/**
 * F8 · Errores a Sentry (capa gratuita), opcional. Sin PII por diseño: `dataCollection` apagado,
 * sin trazas de rendimiento (cuota gratuita) y todo evento y breadcrumb pasa por el limpiador
 * compartido (cookies, cabeceras de autenticación, cuerpos, tokens en la URL, correos, secretos).
 */
export function initSentry(options: SentryOptions): boolean {
  if (options.dsn === undefined) return false;
  Sentry.init({
    dsn: options.dsn,
    environment: options.environment,
    ...(options.release === undefined ? {} : { release: options.release }),
    // @sentry/node 11 reemplazó `sendDefaultPii` por `dataCollection`: todo apagado (el equivalente
    // a sendDefaultPii: false, más estricto): sin usuario, cookies, cabeceras, cuerpos, query,
    // datos de consultas a la base, entradas/salidas de IA ni variables de los frames.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent', 'content-type'] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    includeServerName: false,
    tracesSampleRate: 0,
    maxBreadcrumbs: 30,
    initialScope: { tags: { service: options.service } },
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
  return true;
}

/** Reporta un error inesperado (5xx). No hace nada si Sentry no está iniciado. */
export function captureUnexpected(error: unknown): void {
  if (Sentry.isInitialized()) Sentry.captureException(error);
}
