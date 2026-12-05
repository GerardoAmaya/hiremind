import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { CandidateMenu } from '@/features/candidate-account/candidate-menu';
import { hasCandidateSessionHint } from '@/lib/candidate/server';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';

/**
 * Marco de la página pública de empleos: barra mínima (la empresa es la protagonista, HireMind
 * firma discreto), idioma, tema y la entrada a la cuenta de candidato, y un pie con la política de
 * datos. Sin navegación de consola.
 */
export async function CareersChrome({ children }: { children: ReactNode }) {
  const t = await getTranslations('careers.chrome');
  // Pista de sesión (sin secreto): solo decide si vale la pena consultar /me en el cliente.
  const hint = await hasCandidateSessionHint();
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#careers-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('skip')}
      </a>
      <header className="border-b border-border/70 bg-background">
        <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 sm:px-8">
          <p className="text-sm text-text-3">
            {t('poweredBy')}{' '}
            <Link
              href="/"
              className="font-medium text-text-2 underline-offset-4 hover:text-foreground hover:underline"
            >
              HireMind AI
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <ThemePreferenceSwitch />
            <LocaleSwitch />
            <CandidateMenu hint={hint} />
          </div>
        </div>
      </header>
      <main id="careers-main" tabIndex={-1} className="flex-1 focus:outline-none">
        {children}
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-text-3 sm:px-8">
          <span>{t('footer')}</span>
          <Link
            href="/privacy"
            className="underline-offset-4 hover:text-foreground hover:underline"
          >
            {t('privacy')}
          </Link>
        </div>
      </footer>
    </div>
  );
}
