import { connection } from 'next/server';
import { CAREERS_CLIENT_NAMESPACES, IntlScope } from '@/i18n/intl-scope';

/**
 * Raíz de careers y de la cuenta de candidato: solo idioma y render por petición. Cada rama pone su
 * marco: la página de una empresa el suyo (masthead con su marca, [orgSlug]/layout.tsx) y las rutas
 * genéricas (cuenta, confirmar, borrar) la barra de HireMind (CareersChrome).
 */
export default async function CareersLayout({ children }: LayoutProps<'/'>) {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta y despublicar se ve al
  // instante (sin caché de páginas).
  await connection();
  return <IntlScope namespaces={CAREERS_CLIENT_NAMESPACES}>{children}</IntlScope>;
}
