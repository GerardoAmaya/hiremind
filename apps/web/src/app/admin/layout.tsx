import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '@/features/admin/admin-shell';
import { IntlScope } from '@/i18n/intl-scope';
import { decideAdminAccess } from '@/lib/admin/guard';

// Panel de la plataforma: fuera de buscadores.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

const ME_TIMEOUT_MS = 2500;

/**
 * Filtro de servidor de /admin: sin sesión o sin `isPlatformAdmin` responde 404 (no revela que
 * el panel existe). Si no puede decidir (access vencido, API caída) deja pasar a la carcasa del
 * cliente, que renueva la sesión y vuelve a comprobar. La API valida cada ruta /v1/admin igual.
 */
export default async function AdminLayout({ children }: LayoutProps<'/admin'>) {
  await connection();
  const store = await cookies();
  const decision = await decideAdminAccess({
    hasCookie: (name) => store.has(name),
    fetchMe: async () => {
      const apiUrl = process.env.API_URL;
      if (!apiUrl) return null;
      // Solo se reenvía la cabecera Cookie (nada más del navegador llega a la API desde aquí).
      const cookieHeader = store
        .getAll()
        .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
        .join('; ');
      try {
        const response = await fetch(`${apiUrl}/v1/auth/me`, {
          headers: { Cookie: cookieHeader, Accept: 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(ME_TIMEOUT_MS),
        });
        const body: unknown = response.ok ? await response.json().catch(() => null) : null;
        return { status: response.status, body };
      } catch {
        return null;
      }
    },
  });
  if (decision === 'not_found') notFound();
  return (
    <IntlScope>
      <AdminShell>{children}</AdminShell>
    </IntlScope>
  );
}
