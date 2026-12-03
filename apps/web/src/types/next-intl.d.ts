import type { Locale } from '@hiremind/shared';
import type messages from '../../messages/es.json';

// Claves de traducción tipadas: un t('...') inexistente falla en typecheck.
declare module 'next-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
