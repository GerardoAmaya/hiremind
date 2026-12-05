import { connection } from 'next/server';
import { CareersChrome } from '@/features/careers/careers-chrome';
import { IntlScope } from '@/i18n/intl-scope';

export default async function CareersLayout({ children }: LayoutProps<'/'>) {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta y despublicar se ve al
  // instante (sin caché de páginas).
  await connection();
  return (
    <IntlScope>
      <CareersChrome>{children}</CareersChrome>
    </IntlScope>
  );
}
