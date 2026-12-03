import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/features/auth/auth-shell';
import { InviteFlow } from '@/features/auth/invite-flow';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('invite');
  // El token va en la URL: sin Referer hacia ningún sitio y fuera de buscadores.
  return {
    title: t('metaTitle'),
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  };
}

export default async function InvitePage({ params }: PageProps<'/invite/[token]'>) {
  const { token } = await params;
  const t = await getTranslations('invite');
  return (
    <AuthShell step={t('step')} headline={t('headline')} lede={t('lede')}>
      <InviteFlow token={token} />
    </AuthShell>
  );
}
