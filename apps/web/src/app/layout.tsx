import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { sentryDsn } from '@/env';
import { ErrorReporter } from '@/features/observability/error-reporter';
import { siteUrl } from '@/lib/site';
import './globals.css';

// Fuentes autoalojadas por next/font: el navegador no hace peticiones a Google (CSP font-src 'self').
const plexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-plex-sans',
  display: 'swap',
});
const plexCondensed = IBM_Plex_Sans_Condensed({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-plex-condensed',
  display: 'swap',
});
const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-plex-mono',
  display: 'swap',
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta');
  return {
    metadataBase: siteUrl(),
    title: { default: 'HireMind AI', template: '%s · HireMind AI' },
    description: t('description'),
    applicationName: 'HireMind AI',
    openGraph: { siteName: 'HireMind AI', type: 'website' },
  };
}

export const viewport: Viewport = { themeColor: '#0b0c0e', colorScheme: 'dark light' };

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  // Idioma real del documento (cookie o Accept-Language), no uno fijo.
  const locale = await getLocale();
  const messages = await getMessages();
  return (
    <html
      lang={locale}
      data-theme="dark"
      // Next desactiva el scroll suave durante los cambios de ruta y lo deja para los anclas.
      data-scroll-behavior="smooth"
      className={`${plexSans.variable} ${plexCondensed.variable} ${plexMono.variable} h-full`}
    >
      <body className="bg-grid min-h-full">
        {/* Solo los textos del límite de error: cada sección pasa los suyos más abajo. */}
        <NextIntlClientProvider messages={{ errorBoundary: messages.errorBoundary }}>
          {children}
        </NextIntlClientProvider>
        <ErrorReporter
          dsn={sentryDsn ? process.env.NEXT_PUBLIC_SENTRY_DSN : undefined}
          environment={process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT}
          release={process.env.NEXT_PUBLIC_SENTRY_RELEASE}
        />
      </body>
    </html>
  );
}
