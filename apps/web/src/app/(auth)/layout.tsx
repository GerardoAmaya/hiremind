import { connection } from 'next/server';
import { IntlScope } from '@/i18n/intl-scope';

export default async function AuthLayout({ children }: LayoutProps<'/'>) {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  return <IntlScope>{children}</IntlScope>;
}
