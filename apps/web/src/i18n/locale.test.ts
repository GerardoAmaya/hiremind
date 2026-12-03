import { describe, expect, it } from 'vitest';
import { resolveLocale } from './locale';

describe('resolveLocale', () => {
  it('prefers a valid cookie value', () => {
    expect(resolveLocale('en', 'es-ES,es;q=0.9')).toBe('en');
  });

  it('ignores an unknown cookie and falls back to Accept-Language by weight', () => {
    expect(resolveLocale('fr', 'fr-FR,en;q=0.8,es;q=0.5')).toBe('en');
    expect(resolveLocale(undefined, 'de;q=1,es-MX;q=0.9,en;q=0.1')).toBe('es');
  });

  it('defaults to Spanish', () => {
    expect(resolveLocale(undefined, null)).toBe('es');
    expect(resolveLocale(undefined, 'de,fr;q=0.5')).toBe('es');
    expect(resolveLocale(undefined, 'en;q=0')).toBe('es');
  });
});
