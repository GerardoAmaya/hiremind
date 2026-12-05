'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon, Skeleton, cn } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { backFallbackHref, canGoBackInSite } from '@/lib/candidate/back-navigation';
import { initialsOf, signInHref } from '@/lib/candidate/paths';
import { setCandidateSession, useCandidateSession } from '@/lib/candidate/session';
import { requestCandidateLeave } from './use-unsaved-guard';

const NAV = [
  { href: '/candidate/profile', key: 'profile', icon: 'file' },
  { href: '/candidate/applications', key: 'applications', icon: 'inbox' },
] as const;

/**
 * Marco de la cuenta de candidato: identidad y navegación en un riel a la izquierda (arriba en
 * móvil) y el contenido a la derecha. Si la sesión ya no vale, vuelve a "Entrar" con returnTo.
 *
 * "Volver atrás" (flecha a la izquierda) solo navega: vuelve en el historial si la entrada anterior
 * es de este sitio y, si no, a la última página de empleos de la pestaña o al inicio. "Cerrar
 * sesión" es otra acción, aparte, con su propio ícono y en tono secundario (antes la flecha
 * cerraba la sesión y se leía como "volver").
 */
export function CandidateAccountShell({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('candidateAccount.shell');
  const session = useCandidateSession(true);
  const pathname = usePathname();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  const deleted = session.status === 'signed-out' && session.reason === 'deleted';
  useEffect(() => {
    if (session.status !== 'signed-out') return;
    router.replace(deleted ? '/candidate/sign-in?deleted=1' : signInHref(pathname));
  }, [session.status, deleted, pathname, router]);

  const signOut = async () => {
    setLeaving(true);
    await candidateAccountApi.logout().catch(() => undefined);
    setCandidateSession(null);
  };

  // Pasa por el guard de cambios sin guardar de "Mi perfil" (pide confirmar antes de salir).
  const goBack = () => {
    requestCandidateLeave(() => {
      if (canGoBackInSite()) router.back();
      else router.push(backFallbackHref());
    });
  };

  const account = session.status === 'signed-in' ? session.session.account : null;

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-8 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-14 lg:py-12">
      <aside className="space-y-6 lg:sticky lg:top-6 lg:self-start">
        <button
          type="button"
          onClick={goBack}
          className="-ml-1 inline-flex min-h-10 items-center gap-2 px-1 text-sm text-text-2 underline-offset-4 transition-colors duration-150 ease-hm-out hover:text-foreground hover:underline"
        >
          <Icon name="arrowLeft" />
          {t('back')}
        </button>
        <div className="flex items-center gap-3 lg:flex-col lg:items-start">
          {account ? (
            <>
              <span
                aria-hidden
                className="inline-flex size-12 shrink-0 items-center justify-center border border-candidate/60 bg-candidate/10 font-mono text-base text-candidate lg:size-14"
              >
                {initialsOf(account.name)}
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium">{account.name}</p>
                <p className="truncate font-mono text-xs text-text-3">{account.email}</p>
              </div>
            </>
          ) : (
            <>
              <Skeleton className="size-12 lg:size-14" />
              <div className="flex-1 space-y-2 lg:w-full">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-40" />
              </div>
            </>
          )}
        </div>
        <nav aria-label={t('nav')}>
          <ul className="flex gap-1 overflow-x-auto border-b border-border lg:flex-col lg:border-b-0 lg:border-l">
            {NAV.map((item) => {
              const active = pathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-2.5 whitespace-nowrap px-3 py-2.5 text-sm transition-colors duration-150 ease-hm-out',
                      '-mb-px border-b-2 lg:-ml-px lg:mb-0 lg:border-b-0 lg:border-l-2',
                      active
                        ? 'border-candidate text-foreground'
                        : 'border-transparent text-text-2 hover:text-foreground',
                    )}
                  >
                    <Icon name={item.icon} className={active ? 'text-candidate' : undefined} />
                    {t(item.key)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {/* Secundario y aparte de la navegación; en móvil está en el menú de la cabecera. */}
        <div className="hidden border-t border-border pt-4 lg:block">
          <button
            type="button"
            disabled={leaving || account === null}
            onClick={() => void signOut()}
            className="inline-flex items-center gap-2 text-sm text-text-3 underline-offset-4 transition-colors duration-150 ease-hm-out hover:text-foreground hover:underline disabled:opacity-60"
          >
            <Icon name="logOut" />
            {leaving ? t('signingOut') : t('signOut')}
          </button>
        </div>
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
