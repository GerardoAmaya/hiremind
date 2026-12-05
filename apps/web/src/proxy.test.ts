// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { EMBED_LOCALE_HEADER } from './i18n/locale';
import { proxy } from './proxy';

/** Cabecera que el proxy reenvía a la página (NextResponse.next({ request: { headers } })). */
function forwarded(response: Response, name: string): string | null {
  return response.headers.get(`x-middleware-request-${name}`);
}

function overridden(response: Response): string[] {
  return (response.headers.get('x-middleware-override-headers') ?? '').split(',').filter(Boolean);
}

describe('proxy: internal headers', () => {
  it('drops a client-sent embed locale on prefetch requests too', () => {
    const prefetches: Record<string, string>[] = [
      { purpose: 'prefetch' },
      { 'next-router-prefetch': '1' },
    ];
    for (const prefetch of prefetches) {
      const res = proxy(
        new NextRequest('http://localhost/careers/acme', {
          headers: { ...prefetch, [EMBED_LOCALE_HEADER]: 'en', 'accept-language': 'es' },
        }),
      );
      // La petición reenviada reemplaza las cabeceras y la del idioma forzado no está.
      expect(overridden(res)).not.toContain(EMBED_LOCALE_HEADER);
      expect(forwarded(res, EMBED_LOCALE_HEADER)).toBeNull();
      // Un prefetch no lleva CSP (no es un documento).
      expect(res.headers.get('content-security-policy')).toBeNull();
    }
  });

  it('drops a client-sent embed locale on normal pages', () => {
    const res = proxy(
      new NextRequest('http://localhost/careers/acme', {
        headers: { [EMBED_LOCALE_HEADER]: 'en' },
      }),
    );
    expect(forwarded(res, EMBED_LOCALE_HEADER)).toBeNull();
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('sets the locale only for the embed page from a whitelisted ?lang', () => {
    const ok = proxy(new NextRequest('http://localhost/careers/acme/embed?lang=en'));
    expect(forwarded(ok, EMBED_LOCALE_HEADER)).toBe('en');
    expect(ok.headers.get('content-security-policy')).toContain('frame-ancestors *');
    const bad = proxy(
      new NextRequest('http://localhost/careers/acme/embed?lang=fr', {
        headers: { [EMBED_LOCALE_HEADER]: 'en' },
      }),
    );
    expect(forwarded(bad, EMBED_LOCALE_HEADER)).toBeNull();
  });

  it('allows framing its own origin from every page (embed preview after client navigation)', () => {
    for (const path of ['/app/applications', '/app/settings/careers', '/careers/acme']) {
      const csp = proxy(
        new NextRequest(`http://localhost${path}`, { headers: { cookie: 'hm_at=x; hm_rt=y' } }),
      ).headers.get('content-security-policy');
      expect(csp).toMatch(/frame-src 'self'/);
      expect(csp).toContain("frame-ancestors 'none'");
    }
  });
});

describe('proxy: candidate photo in img-src', () => {
  it('adds the signed storage origin only on candidate and careers pages', () => {
    const imgSrc = (path: string) =>
      /img-src [^;]*/.exec(
        proxy(new NextRequest(`http://localhost${path}`)).headers.get('content-security-policy') ??
          '',
      )?.[0] ?? '';
    for (const path of ['/candidate/sign-in', '/careers/acme/123']) {
      expect(imgSrc(path)).toContain('r2.cloudflarestorage.com');
    }
    for (const path of ['/careers/acme/embed', '/', '/login', '/i/abc']) {
      expect(imgSrc(path)).not.toContain('r2.cloudflarestorage.com');
    }
  });
});
