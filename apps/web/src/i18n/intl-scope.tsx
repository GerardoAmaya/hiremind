import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import type { ReactNode } from 'react';

/**
 * Activa next-intl solo en las secciones ya traducidas (auth y /app) sin migrar el resto.
 * `lang` en el contenedor corrige el idioma para lectores de pantalla aunque <html> diga "es".
 */
export async function IntlScope({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <NextIntlClientProvider>
      <div lang={locale} className="min-h-screen">
        {children}
      </div>
    </NextIntlClientProvider>
  );
}
