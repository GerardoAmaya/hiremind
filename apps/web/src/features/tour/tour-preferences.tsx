'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Notice } from '@hiremind/ui';
import { useTours } from './tour-provider';

/** Preferencias del usuario: volver a ver todos los recorridos guiados. */
export function TourPreferences() {
  const t = useTranslations('tours.ui');
  const { reset } = useTours();
  const [done, setDone] = useState(false);
  return (
    <div
      data-tour="preferences"
      className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="space-y-1">
        <h2 className="label-mono text-text-3">{t('resetTitle')}</h2>
        <p className="text-sm text-text-2">{t('resetBody')}</p>
      </div>
      <div className="flex flex-col items-start gap-2 sm:items-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            reset();
            setDone(true);
          }}
        >
          {t('resetAction')}
        </Button>
        <div aria-live="polite">
          {done ? (
            <Notice tone="pass" className="text-xs">
              {t('resetDone')}
            </Notice>
          ) : null}
        </div>
      </div>
    </div>
  );
}
