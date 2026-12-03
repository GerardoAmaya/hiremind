import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/features/auth/auth-shell';
import { GoogleRegisterForm } from '@/features/auth/google-register-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('google.register');
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

export default async function GoogleRegisterPage() {
  const t = await getTranslations('google.register');
  return (
    <AuthShell step={t('step')} headline={t('headline')} lede={t('lede')}>
      <GoogleRegisterForm />
    </AuthShell>
  );
}
