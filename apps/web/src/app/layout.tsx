import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from 'next/font/google';
import { getLocale, getTranslations } from 'next-intl/server';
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
    title: { default: 'HireMind AI', template: '%s · HireMind AI' },
    description: t('description'),
  };
}

export const viewport: Viewport = { themeColor: '#0b0c0e', colorScheme: 'dark light' };

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  // Idioma real del documento (cookie o Accept-Language), no uno fijo.
  const locale = await getLocale();
  return (
    <html
      lang={locale}
      data-theme="dark"
      className={`${plexSans.variable} ${plexCondensed.variable} ${plexMono.variable} h-full`}
    >
      <body className="bg-grid min-h-full">{children}</body>
    </html>
  );
}
