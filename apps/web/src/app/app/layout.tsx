import type { Metadata } from 'next';
import { connection } from 'next/server';
import { AppShell } from '@/features/shell/app-shell';
import { IntlScope } from '@/i18n/intl-scope';

// Consola privada: fuera de buscadores en todas sus rutas.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function WorkspaceLayout({ children }: LayoutProps<'/app'>) {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  return (
    <IntlScope>
      <AppShell>{children}</AppShell>
    </IntlScope>
  );
}
