'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { sanitizeCandidateReturnTo } from '@hiremind/shared';
import { Icon, ProfileAvatar, Skeleton, cn } from '@hiremind/ui';
import { setCandidateSession, useCandidateSession } from '@/lib/candidate/session';
import { rememberCareersPath } from '@/lib/candidate/back-navigation';
import { initialsOf, signInHref } from '@/lib/candidate/paths';

/**
 * Entrada de la cuenta de candidato en la cabecera de /careers: "Entrar" sin sesión; con sesión,
 * un botón con la foto (solo la ve la persona) o las iniciales (cian, el color del candidato) que
 * abre un menú de enlaces.
 * Patrón de divulgación (botón + lista), Esc y clic fuera cierran y el foco vuelve al botón.
 */
export function CandidateMenu({
  hint,
  inline = false,
}: {
  readonly hint: boolean;
  /**
   * El menú se abre en el flujo (debajo del botón, a todo el ancho) en vez de flotar: para usarlo
   * dentro de la hoja de preferencias en móvil, donde un menú flotante quedaría recortado.
   */
  readonly inline?: boolean;
}) {
  const t = useTranslations('candidateAccount.menu');
  const session = useCandidateSession(hint);
  const pathname = usePathname();
  // El menú queda abierto solo en la ruta donde se abrió: navegar lo cierra sin efectos.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const setOpen = (value: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof value === 'function' ? value(open) : value;
    setOpenAt(next ? pathname : null);
  };
  const [leaving, setLeaving] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // Vive en la cabecera de /careers y /candidate: recuerda la última página de empleos de la
  // pestaña para el "Volver atrás" de la cuenta cuando no hay historial propio.
  useEffect(() => {
    rememberCareersPath(pathname);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpenAt(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenAt(null);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (session.status === 'loading') {
    return <Skeleton className="h-9 w-24" />;
  }

  if (session.status !== 'signed-in') {
    // Volver a la vacante tras entrar (solo rutas de /careers o /candidate).
    const back = sanitizeCandidateReturnTo(pathname);
    return (
      <Link
        href={signInHref(back?.startsWith('/careers') ? back : null)}
        className="inline-flex h-9 items-center gap-2 border border-candidate/60 px-3 text-sm text-candidate transition-colors duration-150 ease-hm-out hover:bg-candidate/10"
      >
        <Icon name="userCheck" />
        {t('signIn')}
      </Link>
    );
  }

  const { account } = session.session;
  const signOut = async () => {
    setLeaving(true);
    // Import dinámico: el cliente de la API no viaja con la cabecera de /careers.
    await import('@/lib/api/candidate-account')
      .then(({ candidateAccountApi }) => candidateAccountApi.logout())
      .catch(() => undefined);
    // En /candidate/* el marco de la cuenta ve la sesión cerrada y lleva a "Entrar".
    setCandidateSession(null);
    setLeaving(false);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className="inline-flex h-9 items-center gap-2 border border-border text-sm sm:pr-3 text-text-2 transition-colors duration-150 ease-hm-out hover:border-candidate/60 hover:text-foreground aria-expanded:border-candidate/60"
      >
        <ProfileAvatar
          initials={initialsOf(account.name)}
          src={account.photoUrl}
          size="xs"
          framed={false}
          className="h-full bg-candidate/15"
        />
        {/* Nombre accesible = texto visible (+ contexto solo para lectores): WCAG 2.5.3. */}
        <span className="hidden max-w-[12ch] truncate sm:block">{account.name.split(' ')[0]}</span>
        <span className="sr-only">{t('open')}</span>
      </button>
      <div
        id={menuId}
        hidden={!open}
        className={cn(
          'border border-border bg-panel',
          inline ? 'mt-2 w-full' : 'absolute right-0 top-full z-40 mt-2 w-64 shadow-hm-pop',
        )}
      >
        <p className="border-b border-border px-4 py-3 text-xs text-text-3">
          {t('signedInAs')}
          <span className="mt-0.5 block truncate font-mono text-text-2">{account.email}</span>
        </p>
        <ul className="py-1">
          <MenuLink href="/candidate/profile" icon="file" label={t('profile')} />
          <MenuLink href="/candidate/applications" icon="inbox" label={t('applications')} />
        </ul>
        <div className="border-t border-border py-1">
          <button
            type="button"
            disabled={leaving}
            onClick={() => void signOut()}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-text-2 hover:bg-panel-raised hover:text-foreground disabled:opacity-60"
          >
            <Icon name="logOut" />
            {t('signOut')}
          </button>
        </div>
      </div>
    </div>
  );
}

function MenuLink({
  href,
  icon,
  label,
}: {
  readonly href: string;
  readonly icon: 'file' | 'inbox';
  readonly label: string;
}) {
  const pathname = usePathname();
  const active = pathname === href;
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-panel-raised hover:text-foreground',
          active ? 'text-candidate' : 'text-text-2',
        )}
      >
        <Icon name={icon} />
        {label}
      </Link>
    </li>
  );
}
