import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { CandidateMenu } from '@/features/candidate-account/candidate-menu';
import { hasCandidateSessionHint } from '@/lib/candidate/server';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';
import { CareersFooter } from './careers-footer';

/**
 * Marco de las rutas genéricas de careers (cuenta de candidato, confirmar, borrar): barra mínima,
 * fija desde sm (HireMind firma discreto), idioma, tema y la entrada a la cuenta de candidato, y un
 * pie con la
 * política de datos (su texto cambia en el área de la cuenta). Sin navegación de consola. La página
 * de una empresa usa su propio marco (CareersOrgChrome).
 */
/** Inicio del área del candidato: la lista de sus postulaciones. */
const CANDIDATE_HOME = '/candidate/applications';

export async function CareersChrome({ children }: { children: ReactNode }) {
  const t = await getTranslations('careers.chrome');
  // Pista de sesión (sin secreto): solo decide si vale la pena consultar /me en el cliente.
  const hint = await hasCandidateSessionHint();
  const credit = (
    <>
      {t('poweredBy')} <span className="font-medium text-text-2">HireMind AI</span>
    </>
  );
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#careers-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('skip')}
      </a>
      {/* Fija solo desde sm: en móvil la barra envuelve a dos líneas (~90 px) y, pegada arriba,
          taparía los campos enfocados de los formularios (WCAG 2.2, 2.4.11). */}
      <header
        data-careers-chrome
        className="border-b border-border/70 bg-background sm:sticky sm:top-0 sm:z-40"
      >
        <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 sm:px-8">
          {/* Con sesión de candidato el crédito lleva a su inicio (sus postulaciones). Sin sesión
              es solo texto: nunca manda al candidato a la landing de HireMind. */}
          {hint ? (
            <Link
              href={CANDIDATE_HOME}
              className="rounded-sm text-sm text-text-3 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {credit}
            </Link>
          ) : (
            <p className="text-sm text-text-3">{credit}</p>
          )}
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
          <CareersFooter />
        </div>
      </footer>
    </div>
  );
}
