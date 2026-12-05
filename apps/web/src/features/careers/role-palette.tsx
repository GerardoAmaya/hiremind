'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { PublicJobSummary } from '@hiremind/shared';
import {
  CommandPalette,
  isEditable,
  Kbd,
  Toast,
  type Command,
  type ToastProps,
} from '@hiremind/ui';
import { useThemeCommands } from '@/features/theme/theme-preference';
import { LOCALE_COOKIE } from '@/i18n/locale';
import { careersPath } from '@/lib/careers/paths';

export interface RolePaletteProps {
  readonly slug: string;
  readonly jobs: readonly PublicJobSummary[];
  /** id del campo de búsqueda del índice: Cmd+K también funciona con el foco en él. */
  readonly searchId: string;
  /** Aplica el filtro "remoto" (null si ninguna vacante es remota: la acción no se ofrece). */
  readonly remote: (() => void) | null;
  readonly open: boolean;
  readonly setOpen: Dispatch<SetStateAction<boolean>>;
}

/**
 * Paleta Cmd+K / Ctrl+K de la página de empleos (la de la consola, sin cambios): saltar a una
 * vacante escribiendo, filtrar por remoto, cambiar idioma o tema y copiar el enlace. El atajo no
 * actúa mientras se escribe en otro campo (salvo la búsqueda de vacantes, que es "lo mismo").
 * No existe en el insertable.
 */
export function RolePalette({ slug, jobs, searchId, remote, open, setOpen }: RolePaletteProps) {
  const t = useTranslations('careers.palette');
  const tc = useTranslations('careers.categories');
  const tl = useTranslations('careers.levels');
  const locale = useLocale();
  const router = useRouter();
  const themeCommands = useThemeCommands();
  // Resultado de "Copiar enlace": la paleta ya se cerró cuando el portapapeles responde, así que el
  // aviso va fuera de ella (región viva del Toast, siempre montada).
  const [toast, setToast] = useState<ToastProps['toast']>(null);
  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k') {
        return;
      }
      const target = event.target;
      if (isEditable(target) && !(target instanceof HTMLElement && target.id === searchId)) return;
      event.preventDefault();
      setOpen((value) => !value);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [searchId, setOpen]);

  const switchLocale = useCallback(() => {
    const next = locale === 'es' ? 'en' : 'es';
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    router.refresh();
  }, [locale, router]);

  const commands = useMemo<Command[]>(() => {
    const roles: Command[] = jobs.map((job) => ({
      id: `role-${job.id}`,
      label: job.title,
      group: t('roles'),
      hint: `${tc(job.category)} · ${tl(job.level)}`,
      keywords: [...job.stack, tc(job.category)],
      onSelect: () => {
        router.push(careersPath(slug, job.id));
      },
    }));
    const actions: Command[] = [];
    if (remote !== null) {
      actions.push({
        id: 'filter-remote',
        label: t('remote'),
        group: t('actions'),
        onSelect: remote,
      });
    }
    actions.push(
      {
        id: 'copy-link',
        label: t('copy'),
        group: t('actions'),
        onSelect: () => {
          const failed = () => {
            setToast({ id: `copy-${String(Date.now())}`, tone: 'warn', title: t('copyFailed') });
          };
          if (typeof navigator.clipboard === 'undefined') {
            failed();
            return;
          }
          navigator.clipboard
            .writeText(window.location.href)
            .then(() => {
              setToast({ id: `copy-${String(Date.now())}`, tone: 'pass', title: t('copied') });
            })
            .catch(failed);
        },
      },
      { id: 'locale', label: t('locale'), group: t('actions'), onSelect: switchLocale },
    );
    return [...roles, ...actions, ...themeCommands];
  }, [jobs, t, tc, tl, router, slug, remote, switchLocale, themeCommands]);

  return (
    <>
      <CommandPalette
        commands={commands}
        open={open}
        onOpenChange={setOpen}
        label={t('label')}
        placeholder={t('placeholder')}
        emptyText={t('empty')}
        footer={
          <>
            <span className="inline-flex items-center gap-1.5">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> {t('footerMove')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Kbd>Enter</Kbd> {t('footerOpen')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Kbd>Esc</Kbd> {t('footerClose')}
            </span>
          </>
        }
      />
      <Toast toast={toast} dismissLabel={t('dismiss')} onDismiss={dismissToast} durationMs={4000} />
    </>
  );
}
