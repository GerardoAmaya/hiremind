import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { MonoLabel } from '@hiremind/ui';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';

/**
 * Marco del área del candidato (sin cuenta): una columna legible en móvil, cabecera mínima con
 * idioma y pie con el enlace a "Qué datos guardamos". Sin navegación de la consola de empresa.
 */
export async function CandidateShell({ children }: { children: ReactNode }) {
  const t = await getTranslations('candidate');
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#candidate-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('skip')}
      </a>
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-4 px-4 sm:px-6">
          <MonoLabel className="text-amber-text">HireMind // {t('area')}</MonoLabel>
          <div className="flex items-center gap-3">
            <ThemePreferenceSwitch />
            <LocaleSwitch />
          </div>
        </div>
      </header>
      <main id="candidate-main" tabIndex={-1} className="flex-1 focus:outline-none">
        <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">{children}</div>
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-text-3 sm:px-6">
          <span>{t('footer')}</span>
          <Link
            href="/privacy"
            className="font-mono uppercase tracking-[0.12em] hover:text-foreground"
          >
            {t('privacyLink')}
          </Link>
        </div>
      </footer>
    </div>
  );
}
