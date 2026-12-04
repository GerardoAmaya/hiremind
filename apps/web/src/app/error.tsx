'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { Button, HudFrame } from '@hiremind/ui';
import { reportError } from '@/lib/sentry/reporter';

/**
 * Límite de error de las páginas: mensaje sin detalles técnicos (nada de pila hacia el usuario),
 * reintento y vuelta al inicio. El error se reporta a Sentry si está configurado.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('errorBoundary');
  useEffect(() => {
    reportError(error, {
      mechanism: 'boundary',
      ...(error.digest ? { digest: error.digest } : {}),
    });
  }, [error]);
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6">
      <HudFrame className="space-y-4 p-8">
        <p className="label-mono text-fail">{t('eyebrow')}</p>
        <h1 className="font-condensed text-3xl font-semibold">{t('title')}</h1>
        <p className="text-text-2">{t('body')}</p>
        {error.digest ? (
          <p className="font-mono text-xs text-text-3">
            {t('reference', { digest: error.digest })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button onClick={reset}>{t('retry')}</Button>
          <Link
            href="/"
            className="inline-flex h-10 items-center font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-amber-text"
          >
            {t('home')}
          </Link>
        </div>
      </HudFrame>
    </main>
  );
}
