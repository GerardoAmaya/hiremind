import { BRAND_HEX_PATTERN, type BrandTheme, type BrandTokens } from '@hiremind/shared';

/**
 * CSS del color de marca de una empresa en careers (fase B). Redefine las cinco variables del
 * scope [data-careers-brand] (ver packages/ui/styles/careers.css) con los tokens AA que derivó la
 * API, uno por tema, con los mismos selectores de tema que tokens.css (data-theme vive en <html>):
 * oscuro por defecto, claro fijo, sistema con prefers-color-scheme e impresión siempre clara.
 *
 * Cada valor se vuelve a comprobar con /^#[0-9a-f]{6}$/ aquí, justo antes de interpolarlo: si
 * cualquiera falla no hay CSS (null) y la página se queda con el ámbar. Nunca se pega texto de la
 * API en una hoja de estilos sin validar.
 */
export function brandCss(tokens: BrandTokens | null | undefined): string | null {
  if (tokens == null) return null;
  const block = (theme: BrandTheme | undefined): string | null => {
    if (theme == null) return null;
    const values = [theme.brand, theme.brandText, theme.brandMark, theme.onBrand, theme.brandHover];
    if (!values.every((value) => typeof value === 'string' && BRAND_HEX_PATTERN.test(value))) {
      return null;
    }
    return `--hm-brand:${theme.brand};--hm-brand-text:${theme.brandText};--hm-brand-mark:${theme.brandMark};--hm-on-brand:${theme.onBrand};--hm-brand-hover:${theme.brandHover}`;
  };
  const dark = block(tokens.dark);
  const light = block(tokens.light);
  if (dark === null || light === null) return null;
  // Especificidad: "html [data-careers-brand]" (0,1,1) gana a la regla base de careers.css (0,1,0);
  // los temas claros (0,2,0) ganan al oscuro, y la impresión va al final con la misma.
  return [
    `html [data-careers-brand]{${dark}}`,
    `[data-theme='light'] [data-careers-brand]{${light}}`,
    `@media (prefers-color-scheme: light){[data-theme='system'] [data-careers-brand]{${light}}}`,
    `@media print{[data-theme] [data-careers-brand]{${light}}}`,
  ].join('');
}
