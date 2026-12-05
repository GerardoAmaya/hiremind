'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useTransition } from 'react';
import type { Locale } from '@hiremind/shared';
import { SegmentedControl, cn } from '@hiremind/ui';
import { LOCALE_COOKIE, LOCALES } from '@/i18n/locale';

/** Cambia el idioma guardando la preferencia en una cookie (no sensible) y re-renderizando. */
export function LocaleSwitch({ className }: { readonly className?: string }) {
  const locale = useLocale();
  const t = useTranslations('common');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Nombre único por instancia: la página de empleos puede tener dos (pie y preferencias) y con un
  // nombre fijo compartirían ids y un mismo grupo de radios (solo uno marcado entre los cuatro).
  const name = `locale-${useId()}`;

  const change = (next: Locale) => {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    startTransition(() => router.refresh());
  };

  return (
    <SegmentedControl
      name={name}
      legend={t('language')}
      hideLegend
      size="sm"
      value={locale}
      onChange={change}
      disabled={pending}
      options={LOCALES.map((value) => ({ value, label: t(`languages.${value}`) }))}
      className={cn('w-32', className)}
    />
  );
}
