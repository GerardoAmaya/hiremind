import type { Metadata } from 'next';
import { connection } from 'next/server';
import { CandidateShell } from '@/features/candidate-area/candidate-shell';
import { IntlScope } from '@/i18n/intl-scope';

// El link del candidato lleva un token: sin Referer hacia ningún sitio y fuera de buscadores.
// (next.config.ts además envía Referrer-Policy y X-Robots-Tag como cabeceras.)
export const metadata: Metadata = {
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default async function CandidateLayout({ children }: LayoutProps<'/'>) {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  return (
    <IntlScope>
      <CandidateShell>{children}</CandidateShell>
    </IntlScope>
  );
}
