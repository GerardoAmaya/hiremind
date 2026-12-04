'use client';

import { useEffect } from 'react';
import { parseSentryDsn } from '@/lib/sentry/dsn';
import { createReporter, setSharedReporter } from '@/lib/sentry/reporter';

/**
 * Instala el reporte de errores no capturados (window.onerror y promesas rechazadas) solo si hay
 * DSN de Sentry. Se monta una vez en el layout raíz; sin DSN no hace nada ni carga nada.
 */
export function ErrorReporter({
  dsn,
  environment,
  release,
}: {
  dsn: string | undefined;
  environment?: string | undefined;
  release?: string | undefined;
}) {
  useEffect(() => {
    const parsed = parseSentryDsn(dsn);
    if (!parsed) return;
    const reporter = createReporter({ dsn: parsed, environment, release });
    setSharedReporter(reporter);
    const onError = (event: ErrorEvent) => {
      reporter.capture(event.error ?? event.message, { mechanism: 'onerror' });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      // Una petición abortada al navegar no es un error.
      if (event.reason instanceof DOMException && event.reason.name === 'AbortError') return;
      reporter.capture(event.reason, { mechanism: 'unhandledrejection' });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      setSharedReporter(null);
    };
  }, [dsn, environment, release]);
  return null;
}
