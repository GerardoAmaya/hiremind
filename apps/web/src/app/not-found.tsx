import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { NotFoundView } from '@/features/shell/not-found-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('notFound');
  return { title: t('title'), robots: { index: false, follow: false } };
}

export default async function NotFound() {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  const t = await getTranslations('notFound');
  return (
    <NotFoundView
      copy={{ code: t('code'), title: t('title'), body: t('body'), home: t('home') }}
      after={[{ href: '/login', label: t('login') }]}
    />
  );
}
