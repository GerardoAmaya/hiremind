import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { AUTH_COOKIES } from '@hiremind/shared';
import { publicEnv } from '@/env';
import { LandingPage } from '@/features/landing/landing-page';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta');
  return {
    title: { absolute: 'HireMind AI · Mission Control' },
    description: t('description'),
    alternates: { canonical: '/' },
    openGraph: { type: 'website', title: 'HireMind AI', description: t('description') },
    twitter: { card: 'summary_large_image', title: 'HireMind AI', description: t('description') },
  };
}

export default async function HomePage() {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  // Solo la presencia de la cookie (no se lee ni valida el token): con sesión, la cabecera
  // ofrece "Ir a la consola" en vez de "Entrar". La autorización real sigue en la API.
  const store = await cookies();
  const signedIn = store.has(AUTH_COOKIES.access) || store.has(AUTH_COOKIES.refresh);
  return (
    <LandingPage signedIn={signedIn} turnstileSiteKey={publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY} />
  );
}
