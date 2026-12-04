import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { MonoLabel } from '@hiremind/ui';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';
import { IntlScope } from '@/i18n/intl-scope';

// El enlace compartido lleva un token: sin Referer hacia ningún sitio y fuera de buscadores.
// (next.config.ts además envía Referrer-Policy, X-Robots-Tag y Cache-Control como cabeceras.)
export const metadata: Metadata = {
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default async function SharedReportLayout({ children }: LayoutProps<'/r'>) {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  return (
    <IntlScope>
      <SharedShell>{children}</SharedShell>
    </IntlScope>
  );
}

/** Marco mínimo del informe compartido: sin navegación de la consola; al imprimir, solo el informe. */
async function SharedShell({ children }: { children: ReactNode }) {
  const t = await getTranslations('share.public');
  return (
    <div className="flex min-h-screen flex-col print:block print:min-h-0">
      <a
        href="#shared-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('skip')}
      </a>
      <header className="border-b border-border bg-background print:hidden">
        <div className="mx-auto flex min-h-14 max-w-4xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 sm:px-6">
          <MonoLabel className="text-amber-text">
            HireMind
            <span className="hidden min-[400px]:inline">
              {' // '}
              {t('area')}
            </span>
          </MonoLabel>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <ThemePreferenceSwitch />
            <LocaleSwitch />
          </div>
        </div>
      </header>
      <main id="shared-main" tabIndex={-1} className="flex-1 focus:outline-none">
        <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 sm:py-12 print:max-w-none print:p-0">
          {children}
        </div>
      </main>
    </div>
  );
}
