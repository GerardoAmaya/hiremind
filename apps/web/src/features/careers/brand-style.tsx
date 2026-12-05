import type { BrandTokens } from '@hiremind/shared';
import { brandCss } from '@/lib/careers/brand-style';

/**
 * Color de marca de la empresa en su página de empleos: un <style> con el nonce de la petición
 * (la CSP solo acepta estilos con nonce; nada de atributos style en el HTML del servidor). Sin
 * color propio, o con cualquier valor que no sea #rrggbb, no se pinta nada y la página usa el
 * ámbar del sistema.
 */
export function BrandStyle({ tokens, nonce }: { tokens: BrandTokens | null; nonce: string }) {
  const css = brandCss(tokens);
  if (css === null) return null;
  return (
    <style nonce={nonce} data-brand-css="">
      {css}
    </style>
  );
}
