// @vitest-environment jsdom
import { buildCustomRoute } from 'next/dist/lib/build-custom-route';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCsp } from '../csp';
import { securityHeaderRules } from '../security-headers';
import { onceKey, privacyOptOut, sendCareersEvent, toCareersEvent } from './beacon';
import {
  EMBED_HEIGHT_MAX,
  EMBED_HEIGHT_MIN,
  EMBED_MESSAGE_TYPE,
  embedPath,
  embedSnippet,
  isEmbedPath,
  parseEmbedOptions,
} from './embed';

/** Las rutas a las que Next aplicaría cada regla de cabeceras (mismo compilador que Next). */
function headersFor(pathname: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const rule of securityHeaderRules()) {
    const route = buildCustomRoute('header', rule);
    if (!new RegExp(route.regex).test(pathname)) continue;
    for (const header of rule.headers) out.set(header.key, header.value);
  }
  return out;
}

describe('anti-framing headers', () => {
  it.each([
    '/',
    '/app',
    '/app/settings/careers',
    '/login',
    '/careers/acme',
    '/careers/acme/3f1c7f1e-1f7a-4f6a-9d84-0d1f9f8b1a11',
    '/careers/acme/embed/extra',
    '/careers/acme/x/embed',
    '/interview/abc',
  ])('keeps X-Frame-Options DENY on %s', (pathname) => {
    const headers = headersFor(pathname);
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it.each(['/careers/acme/embed', '/careers/acme/embed/'])(
    'lets other sites frame only the embed page (%s)',
    (pathname) => {
      const headers = headersFor(pathname);
      expect(headers.has('X-Frame-Options')).toBe(false);
      // El resto de cabeceras de seguridad sigue igual.
      expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(headers.get('Strict-Transport-Security')).toContain('max-age=');
    },
  );

  it('CSP frame-ancestors stays none unless the embed page asks for it', () => {
    const base = { nonce: 'n', isDev: false, connectSrc: [] };
    expect(buildCsp(base)).toContain("frame-ancestors 'none'");
    expect(buildCsp({ ...base, frameAncestors: [] })).toContain("frame-ancestors 'none'");
    expect(buildCsp({ ...base, frameAncestors: ['*'] })).toContain('frame-ancestors *');
  });
});

describe('embed options', () => {
  it('recognizes only the exact embed path with a valid slug', () => {
    expect(isEmbedPath('/careers/acme/embed')).toBe(true);
    expect(isEmbedPath('/careers/acme-labs/embed/')).toBe(true);
    expect(isEmbedPath('/careers/acme/embed/x')).toBe(false);
    expect(isEmbedPath('/careers/acme')).toBe(false);
    expect(isEmbedPath('/careers/ACME!/embed')).toBe(false);
    expect(isEmbedPath('/app/careers/acme/embed')).toBe(false);
  });

  it('whitelists theme and lang', () => {
    expect(parseEmbedOptions({})).toEqual({ theme: 'dark', lang: null });
    expect(parseEmbedOptions({ theme: 'light', lang: 'en' })).toEqual({
      theme: 'light',
      lang: 'en',
    });
    expect(parseEmbedOptions({ theme: 'neon', lang: 'fr' })).toEqual({ theme: 'dark', lang: null });
    expect(parseEmbedOptions({ theme: ['light', 'dark'], lang: ['es'] })).toEqual({
      theme: 'light',
      lang: 'es',
    });
    expect(parseEmbedOptions({ theme: '"><script>' })).toEqual({ theme: 'dark', lang: null });
  });

  it('builds the embed path', () => {
    expect(embedPath('acme', { theme: 'dark', lang: null })).toBe('/careers/acme/embed?theme=dark');
    expect(embedPath('acme', { theme: 'light', lang: 'en' })).toBe(
      '/careers/acme/embed?theme=light&lang=en',
    );
  });
});

describe('embedSnippet', () => {
  const base = {
    origin: 'https://hiremind.example/some/path',
    slug: 'acme',
    title: 'Jobs at "Acme" <Labs> & co',
    theme: 'light' as const,
    lang: 'es' as const,
  };

  it('escapes the title and uses only the origin', () => {
    const snippet = embedSnippet({ ...base, autoHeight: false });
    expect(snippet).toContain(
      'src="https://hiremind.example/careers/acme/embed?theme=light&amp;lang=es"',
    );
    expect(snippet).toContain('title="Jobs at &quot;Acme&quot; &lt;Labs&gt; &amp; co"');
    expect(snippet).toContain(
      'sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"',
    );
    expect(snippet).not.toContain('<script>');
    expect(snippet).toContain('height:720px');
  });

  it('auto-height script validates origin, source window and message shape', () => {
    const snippet = embedSnippet({ ...base, autoHeight: true });
    expect(snippet).toContain('event.origin !== origin');
    expect(snippet).toContain('event.source !== frame.contentWindow');
    expect(snippet).toContain(JSON.stringify(EMBED_MESSAGE_TYPE));
    expect(snippet).toContain('var origin = "https://hiremind.example"');
    expect(snippet).toContain(String(EMBED_HEIGHT_MIN));
    expect(snippet).toContain(String(EMBED_HEIGHT_MAX));
  });

  it('refuses an invalid slug', () => {
    expect(() => embedSnippet({ ...base, slug: 'a"><script>', autoHeight: true })).toThrow(
      'invalid slug',
    );
  });
});

describe('careers beacon', () => {
  const sendBeacon = vi.fn<(url: string, data?: BodyInit | null) => boolean>(() => true);
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  const job = '3f1c7f1e-1f7a-4f6a-9d84-0d1f9f8b1a11';

  beforeEach(() => {
    window.sessionStorage.clear();
    Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
    Object.defineProperty(navigator, 'doNotTrack', { value: null, configurable: true });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    sendBeacon.mockClear();
    fetchMock.mockClear();
    vi.unstubAllGlobals();
  });

  it('guards the event shape without zod (same contract as the API whitelist)', () => {
    expect(toCareersEvent({ type: 'view' })).toEqual({ type: 'view' });
    expect(toCareersEvent({ type: 'apply_start', jobId: job })).toEqual({
      type: 'apply_start',
      jobId: job,
    });
    expect(toCareersEvent({ type: 'apply_start' })).toBeNull();
    expect(toCareersEvent({ type: 'view', jobId: 'nope' })).toBeNull();
    expect(toCareersEvent({ type: 'click' } as never)).toBeNull();
    // Campos de más no viajan.
    expect(toCareersEvent({ type: 'view', extra: 1 } as never)).toEqual({ type: 'view' });
  });

  it('detects DNT and GPC', () => {
    expect(privacyOptOut({ doNotTrack: '1' })).toBe(true);
    expect(privacyOptOut({ globalPrivacyControl: true })).toBe(true);
    expect(privacyOptOut({}, { doNotTrack: '1' })).toBe(true);
    expect(privacyOptOut({ doNotTrack: '0', globalPrivacyControl: false })).toBe(false);
    expect(privacyOptOut(undefined)).toBe(true);
  });

  it('sends one first-party beacon per tab and event', () => {
    sendCareersEvent('acme', { type: 'view', jobId: job });
    sendCareersEvent('acme', { type: 'view', jobId: job });
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sendBeacon.mock.calls[0]?.[0]).toBe('/api/v1/careers/acme/events');
    expect(window.sessionStorage.getItem(onceKey('acme', { type: 'view', jobId: job }))).toBe('1');
    sendCareersEvent('acme', { type: 'apply_start', jobId: job });
    expect(sendBeacon).toHaveBeenCalledTimes(2);
  });

  it('falls back to fetch without credentials when sendBeacon refuses', () => {
    sendBeacon.mockReturnValueOnce(false);
    sendCareersEvent('acme', { type: 'view' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/careers/acme/events',
      expect.objectContaining({ method: 'POST', keepalive: true, credentials: 'omit' }),
    );
  });

  it('sends nothing with Do Not Track or an invalid event', () => {
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    sendCareersEvent('acme', { type: 'view' });
    Object.defineProperty(navigator, 'doNotTrack', { value: null, configurable: true });
    // apply_start sin vacante no pasa la validación.
    sendCareersEvent('acme', { type: 'apply_start' });
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
