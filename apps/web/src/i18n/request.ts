import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { EMBED_LOCALE_HEADER, isLocale, LOCALE_COOKIE, resolveLocale } from './locale';
import en from '../../messages/en.json';
import es from '../../messages/es.json';

const MESSAGES = { es, en } as const;

export default getRequestConfig(async () => {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  // La página insertable puede forzar el idioma (?lang=); el proxy pone la cabecera solo ahí.
  const forced = headerList.get(EMBED_LOCALE_HEADER);
  const locale = isLocale(forced)
    ? forced
    : resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value, headerList.get('accept-language'));
  return { locale, messages: MESSAGES[locale], timeZone: 'UTC' };
});
