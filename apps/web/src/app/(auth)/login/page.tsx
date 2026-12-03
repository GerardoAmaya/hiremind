import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/features/auth/auth-shell';
import { LoginForm } from '@/features/auth/login-form';
import { googleErrorKey } from '@/lib/auth/google';
import { safeNextPath } from '@/lib/auth/redirect';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('login');
  return { title: t('metaTitle') };
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const params = await searchParams;
  const t = await getTranslations('login');
  const rawNext = single(params.next);
  const expired = single(params.reason) === 'expired';

  return (
    <AuthShell step={t('step')} headline={t('headline')} lede={t('lede')}>
      <LoginForm
        // Saneado en servidor: nunca redirigimos fuera del propio origen.
        next={safeNextPath(rawNext)}
        tryResume={Boolean(rawNext) && !expired}
        expired={expired}
        // Solo códigos conocidos: el texto de ?error= nunca se pinta tal cual.
        googleError={googleErrorKey(params.error)}
      />
    </AuthShell>
  );
}
