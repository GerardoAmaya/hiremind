import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import type { ReactNode } from 'react';

/**
 * Namespaces que usan los componentes de cliente de la página de empleos (y del área del
 * candidato que comparte su layout) y de la página insertable. Pasar solo estos al cliente quita
 * ~200 KB de mensajes de cada respuesta pública. intl-scope.test.ts verifica que alcanzan.
 */
export const CAREERS_CLIENT_NAMESPACES = ['candidateAccount', 'careers', 'common', 'notFound'];
export const EMBED_CLIENT_NAMESPACES = ['careers'];

/**
 * Activa next-intl solo en las secciones ya traducidas (auth y /app) sin migrar el resto.
 * `lang` en el contenedor corrige el idioma para lectores de pantalla aunque <html> diga "es".
 * Con `namespaces`, el cliente recibe solo esos mensajes (por defecto, todos).
 */
export async function IntlScope({
  children,
  namespaces,
}: {
  children: ReactNode;
  namespaces?: readonly string[];
}) {
  const locale = await getLocale();
  const messages =
    namespaces === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(await getMessages()).filter(([key]) => namespaces.includes(key)),
        );
  return (
    <NextIntlClientProvider {...(messages === undefined ? {} : { messages })}>
      <div lang={locale} className="min-h-screen">
        {children}
      </div>
    </NextIntlClientProvider>
  );
}
