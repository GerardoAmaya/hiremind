/**
 * Preferencia de tema del producto. Oscuro por defecto (Mission Control); claro opcional;
 * 'system' sigue a prefers-color-scheme solo con CSS (ver styles/tokens.css).
 */
export const THEME_PREFERENCES = ['system', 'dark', 'light'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = Exclude<ThemePreference, 'system'>;

export const DEFAULT_THEME: ThemePreference = 'dark';

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && (THEME_PREFERENCES as readonly string[]).includes(value);
}

/** Valor de cookie desconocido o ausente → tema por defecto. */
export function resolveThemePreference(value: string | undefined): ThemePreference {
  return isThemePreference(value) ? value : DEFAULT_THEME;
}

/**
 * Color de fondo de cada tema para <meta name="theme-color"> (la barra del navegador).
 * Debe coincidir con --hm-bg de tokens.css: el test de tokens lo comprueba.
 */
export const THEME_BACKGROUND: Readonly<Record<ResolvedTheme, string>> = {
  dark: '#0b0c0e',
  light: '#f3f4f6',
};
