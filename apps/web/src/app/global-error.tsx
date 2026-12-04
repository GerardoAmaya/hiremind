'use client';

import { useEffect, useState } from 'react';
import { isThemePreference, type ThemePreference } from '@hiremind/ui';
import { THEME_COOKIE } from '@/features/theme/theme-constants';
import { reportError } from '@/lib/sentry/reporter';
import './globals.css';

/**
 * Último recurso si falla el propio layout raíz: aquí no hay proveedor de idioma ni sesión, así
 * que el texto va en los dos idiomas del producto. Sin detalles técnicos hacia el usuario.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Respeta el tema elegido (cookie); sin ella, el del sistema operativo.
  const [theme] = useState<ThemePreference>(() => {
    if (typeof document === 'undefined') return 'system';
    const value = new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]+)`).exec(document.cookie)?.[1];
    return isThemePreference(value) ? value : 'system';
  });
  useEffect(() => {
    reportError(error, { mechanism: 'global-boundary' });
  }, [error]);
  return (
    <html lang="es" data-theme={theme} suppressHydrationWarning>
      <body className="bg-grid min-h-screen">
        <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 px-6">
          <p className="label-mono text-fail">ERR</p>
          <h1 className="text-3xl font-semibold">Algo falló · Something went wrong</h1>
          <button
            type="button"
            onClick={reset}
            className="self-start bg-amber px-4 py-2 font-mono text-xs uppercase tracking-[0.12em] text-on-amber"
          >
            Reintentar · Retry
          </button>
        </main>
      </body>
    </html>
  );
}
