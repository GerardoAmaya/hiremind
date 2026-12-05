import { connection } from 'next/server';
import { EMBED_CLIENT_NAMESPACES, IntlScope } from '@/i18n/intl-scope';

/**
 * Marco de la página insertable de vacantes: sin la barra ni el pie de careers (vive dentro del
 * sitio de la empresa). Render por petición: la CSP usa un nonce distinto en cada respuesta.
 */
export default async function EmbedLayout({ children }: LayoutProps<'/'>) {
  await connection();
  return <IntlScope namespaces={EMBED_CLIENT_NAMESPACES}>{children}</IntlScope>;
}
