import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  CANDIDATE_PHOTO_MAX_MB,
  CANDIDATE_PHOTO_SIZE,
  CANDIDATE_PHOTO_URL_TTL_SECONDS,
} from '@hiremind/shared';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';

const MESSAGES = { es, en } as const;
let locale: keyof typeof MESSAGES = 'es';

// La página es un componente de servidor: se sustituye getTranslations por un traductor real con
// los mensajes del idioma, que falla ante cualquier error de formato ICU (argumento faltante o
// renombrado) en vez de mostrar la llave en crudo.
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(
      createTranslator({
        locale,
        messages: MESSAGES[locale],
        namespace: namespace as 'privacy',
        onError: (error) => {
          throw error;
        },
      }),
    ),
}));

async function renderPage(lang: keyof typeof MESSAGES): Promise<string> {
  locale = lang;
  const { default: PrivacyPage } = await import('@/app/(candidate)/privacy/page');
  return renderToStaticMarkup(await PrivacyPage());
}

afterEach(() => {
  locale = 'es';
});

describe('/privacy candidate account section', () => {
  it.each([
    ['es', 'Foto de perfil (opcional)', `${CANDIDATE_PHOTO_URL_TTL_SECONDS / 60} minutos`],
    ['en', 'Profile photo (optional)', `${CANDIDATE_PHOTO_URL_TTL_SECONDS / 60} minutes`],
  ] as const)(
    'renders the photo item with the shared figures (%s)',
    async (lang, title, minutes) => {
      const html = await renderPage(lang);
      expect(html).toContain(CANDIDATE_ACCOUNT_CONSENT_VERSION);
      expect(html).toContain(title);
      expect(html).toContain(`${CANDIDATE_PHOTO_MAX_MB} MB`);
      expect(html).toContain(`${CANDIDATE_PHOTO_SIZE} × ${CANDIDATE_PHOTO_SIZE} px`);
      expect(html).toContain(minutes);
      // Ningún argumento ICU sin sustituir.
      expect(html).not.toMatch(/\{(maxMb|size|photoMinutes|minutes|version)\}/);
    },
  );
});
