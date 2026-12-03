import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/features/auth/auth-shell';
import { RegisterForm } from '@/features/auth/register-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('register');
  return { title: t('metaTitle') };
}

export default async function RegisterPage() {
  const t = await getTranslations('register');
  return (
    <AuthShell step={t('step')} headline={t('headline')} lede={t('lede')}>
      <RegisterForm />
    </AuthShell>
  );
}
