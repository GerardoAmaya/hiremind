'use client';

import { useTranslations } from 'next-intl';
import { Button, HudFrame, LockGlyph } from '@hiremind/ui';

/**
 * Estado de página completa para miembros de una empresa suspendida por la plataforma. No dice
 * el motivo (lo ve solo el admin de la plataforma): explica qué pasa con los datos y a quién acudir.
 */
export function SuspendedOrg({
  organizationName,
  onLogout,
  loggingOut,
}: {
  organizationName: string;
  onLogout: () => void;
  loggingOut: boolean;
}) {
  const t = useTranslations('suspended');
  return (
    <main
      id="main"
      className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16"
    >
      <HudFrame className="space-y-5 p-8">
        <p className="label-mono flex items-center gap-2 text-fail">
          <LockGlyph />
          {t('eyebrow')}
        </p>
        <h1 className="text-balance font-condensed text-4xl font-semibold leading-tight">
          {t('title', { organization: organizationName })}
        </h1>
        <p className="text-text-2">{t('body')}</p>
        <ul className="space-y-2 border-t border-border pt-4 text-sm text-text-2">
          <li className="flex gap-3">
            <span aria-hidden className="font-mono text-amber-text">
              01
            </span>
            {t('dataKept')}
          </li>
          <li className="flex gap-3">
            <span aria-hidden className="font-mono text-amber-text">
              02
            </span>
            {t('candidates')}
          </li>
          <li className="flex gap-3">
            <span aria-hidden className="font-mono text-amber-text">
              03
            </span>
            {t('contact')}
          </li>
        </ul>
        <Button variant="outline" onClick={onLogout} loading={loggingOut}>
          {t('logout')}
        </Button>
      </HudFrame>
    </main>
  );
}
