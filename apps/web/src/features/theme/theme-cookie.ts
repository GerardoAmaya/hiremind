import { cookies } from 'next/headers';
import type { Viewport } from 'next';
import { resolveThemePreference, THEME_BACKGROUND, type ThemePreference } from '@hiremind/ui';
import { THEME_COOKIE } from './theme-constants';

/** Preferencia guardada (o 'dark' por defecto). Solo en el servidor: pinta <html> sin parpadeo. */
export async function getThemePreference(): Promise<ThemePreference> {
  const store = await cookies();
  return resolveThemePreference(store.get(THEME_COOKIE)?.value);
}

/**
 * Color de la barra del navegador y esquema de color del documento para una preferencia.
 * En 'system' van los dos colores con media query: el navegador elige sin JavaScript.
 */
export function themeViewport(preference: ThemePreference): Viewport {
  if (preference === 'system') {
    return {
      themeColor: [
        { media: '(prefers-color-scheme: light)', color: THEME_BACKGROUND.light },
        { media: '(prefers-color-scheme: dark)', color: THEME_BACKGROUND.dark },
      ],
      colorScheme: 'light dark',
    };
  }
  return { themeColor: THEME_BACKGROUND[preference], colorScheme: preference };
}
