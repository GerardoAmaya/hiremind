'use client';

import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  isThemePreference,
  THEME_BACKGROUND,
  ThemeSwitch,
  type Command,
  type ThemePreference,
} from '@hiremind/ui';
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE } from './theme-constants';

/*
 * La preferencia vive en el atributo data-theme de <html> (lo pinta el servidor desde la cookie).
 * Todos los selectores leen ese atributo, así que se mantienen sincronizados sin estado global.
 */

const InitialTheme = createContext<ThemePreference>('dark');

/** Da a los selectores el valor que pintó el servidor (para hidratar sin desajustes). */
export function ThemeProvider({
  initial,
  children,
}: {
  initial: ThemePreference;
  children: ReactNode;
}) {
  return <InitialTheme value={initial}>{children}</InitialTheme>;
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    observer.disconnect();
  };
}

function readDocumentTheme(): ThemePreference {
  const value = document.documentElement.dataset.theme;
  return isThemePreference(value) ? value : 'dark';
}

/** Ajusta <meta name="theme-color"> y color-scheme sin quitar nodos que gestiona Next. */
function syncThemeMeta(next: ThemePreference): void {
  const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const media = meta.media;
    const resolved =
      next !== 'system'
        ? next
        : media.includes('light')
          ? 'light'
          : media.includes('dark')
            ? 'dark'
            : prefersLight
              ? 'light'
              : 'dark';
    meta.content = THEME_BACKGROUND[resolved];
  }
  const scheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (scheme) scheme.content = next === 'system' ? 'light dark' : next;
}

/** Duración del círculo que revela el tema nuevo (suave, sin hacerse lento). */
const THEME_REVEAL_MS = 600;

/**
 * Cambia el tema: guarda la cookie (1 año, SameSite=Lax, Secure en HTTPS), cambia el atributo y,
 * si el navegador tiene View Transitions y no se pidió menos movimiento, revela la paleta nueva
 * en círculo desde el control pulsado.
 */
export function applyThemePreference(next: ThemePreference, origin?: HTMLElement): void {
  const root = document.documentElement;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${THEME_COOKIE}=${next}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  if (root.dataset.theme === next) return;

  const swap = () => {
    root.dataset.theme = next;
    syncThemeMeta(next);
  };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof document.startViewTransition !== 'function' || reduced) {
    swap();
    return;
  }
  // Origen del círculo: el centro del control, o el centro arriba (paleta de comandos). El radio
  // llega justo a la esquina más lejana: así la curva se ve completa, sin terminar antes de tiempo.
  const rect = origin?.getBoundingClientRect();
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
  const y = rect ? rect.top + rect.height / 2 : 0;
  const radius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  root.classList.add('hm-theme-vt');
  const transition = document.startViewTransition(swap);
  transition.ready
    .then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        {
          duration: THEME_REVEAL_MS,
          easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    // Si la transición se salta (pestaña oculta, otra transición), el tema ya quedó aplicado.
    .catch(() => undefined);
  void transition.finished.finally(() => {
    root.classList.remove('hm-theme-vt');
  });
}

/** Preferencia actual (sincronizada entre todos los selectores) y su setter. */
export function useThemePreference(): [ThemePreference, typeof applyThemePreference] {
  const initial = useContext(InitialTheme);
  const value = useSyncExternalStore(subscribe, readDocumentTheme, () => initial);
  return [value, applyThemePreference];
}

/** Selector de tema traducido, listo para cabeceras y pies de las carcasas. */
export function ThemePreferenceSwitch({ className }: { className?: string }) {
  const t = useTranslations('common.theme');
  const [value, setTheme] = useThemePreference();
  return (
    <ThemeSwitch
      value={value}
      onChange={setTheme}
      labels={{ legend: t('legend'), system: t('system'), dark: t('dark'), light: t('light') }}
      className={className}
    />
  );
}

/** Comandos de la paleta (Cmd+K): "Tema: claro / oscuro / sistema". */
export function useThemeCommands(): Command[] {
  const t = useTranslations('common.theme');
  const [current] = useThemePreference();
  const set = useCallback((next: ThemePreference) => {
    applyThemePreference(next);
  }, []);
  return useMemo(
    () =>
      (['light', 'dark', 'system'] as const).map((option) => ({
        id: `theme-${option}`,
        label: t(`command.${option}`),
        group: t('group'),
        hint: option === current ? t('current') : undefined,
        keywords: [t('keywords')],
        onSelect: () => {
          set(option);
        },
      })),
    [t, current, set],
  );
}
