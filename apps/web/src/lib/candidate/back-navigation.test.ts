import { describe, expect, it } from 'vitest';
import {
  backFallbackHref,
  canGoBackInSite,
  lastCareersCompanyHref,
  rememberCareersPath,
} from './back-navigation';

class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
}

const fakeWindow = (options: {
  canGoBack?: boolean;
  referrer?: string;
  historyLength?: number;
}): Window =>
  ({
    ...(options.canGoBack !== undefined ? { navigation: { canGoBack: options.canGoBack } } : {}),
    document: { referrer: options.referrer ?? '' },
    history: { length: options.historyLength ?? 1 },
    location: { origin: 'https://hiremind.test' },
  }) as unknown as Window;

describe('candidate back navigation', () => {
  it('goes back only to an entry of this same site', () => {
    expect(canGoBackInSite(fakeWindow({ canGoBack: true }))).toBe(true);
    expect(
      canGoBackInSite(fakeWindow({ canGoBack: false, referrer: 'https://hiremind.test/x' })),
    ).toBe(false);
    // Sin Navigation API: referrer propio y algo de historial.
    expect(
      canGoBackInSite(
        fakeWindow({ referrer: 'https://hiremind.test/careers/a', historyLength: 3 }),
      ),
    ).toBe(true);
    expect(
      canGoBackInSite(fakeWindow({ referrer: 'https://evil.test/careers/a', historyLength: 3 })),
    ).toBe(false);
    expect(canGoBackInSite(fakeWindow({ referrer: '', historyLength: 3 }))).toBe(false);
    expect(
      canGoBackInSite(fakeWindow({ referrer: 'https://hiremind.test/a', historyLength: 1 })),
    ).toBe(false);
    expect(canGoBackInSite(fakeWindow({ referrer: 'not a url', historyLength: 3 }))).toBe(false);
  });

  it('falls back to the last careers page of the tab, else the home page', () => {
    const storage = new MemoryStorage();
    expect(backFallbackHref(storage)).toBe('/');
    rememberCareersPath('/careers/acme-1a2b/0190b6b0-0000-7000-8000-000000000001', storage);
    expect(backFallbackHref(storage)).toBe(
      '/careers/acme-1a2b/0190b6b0-0000-7000-8000-000000000001',
    );
    // Ni la cuenta, ni confirmar o borrar, ni rutas ajenas reemplazan el destino.
    for (const path of [
      '/candidate/profile',
      '/careers/delete',
      '/careers/confirm',
      '/app',
      '//evil.test',
    ]) {
      rememberCareersPath(path, storage);
    }
    expect(backFallbackHref(storage)).toBe(
      '/careers/acme-1a2b/0190b6b0-0000-7000-8000-000000000001',
    );
    // Un valor manipulado en el almacenamiento nunca abre una redirección externa.
    storage.setItem('hm:last-careers-path', 'https://evil.test');
    expect(backFallbackHref(storage)).toBe('/');
  });

  it('derives the company careers page the person came from, or nothing', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    } as unknown as Storage;
    expect(lastCareersCompanyHref(storage)).toBeNull();
    rememberCareersPath(
      '/careers/techteam-solutions/01a23d75-17d2-74af-babd-23d17602c89f',
      storage,
    );
    expect(lastCareersCompanyHref(storage)).toBe('/careers/techteam-solutions');
    rememberCareersPath('/careers/acme', storage);
    expect(lastCareersCompanyHref(storage)).toBe('/careers/acme');
  });
});
