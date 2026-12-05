import { expect, test } from '@playwright/test';
import { URLS } from '../support/env.js';
import { uniqueEmail } from '../support/helpers.js';
import { evidence, owasp } from './owasp.js';
import { apiClient, expectNoLeak } from './support.js';

/** Configuración de seguridad: cabeceras de la web y de la API, CORS y defensa CSRF por Origin. */
test.describe('security headers, CORS and CSRF', () => {
  test(
    'web pages send a nonce CSP and hardened headers',
    owasp('A05:2021', 'API8:2023', 'A03:2021'),
    async () => {
      const web = await apiClient({ baseURL: URLS.web, origin: null });
      for (const path of ['/', '/login', '/register']) {
        const res = await web.get(path);
        expect(res.status(), path).toBe(200);
        const h = res.headers();
        const csp = h['content-security-policy'] ?? '';
        expect(csp, path).toMatch(/script-src[^;]*'nonce-[A-Za-z0-9+/=_-]+'/);
        expect(csp, path).not.toMatch(/script-src[^;]*'unsafe-inline'/);
        expect(csp, path).not.toMatch(/script-src[^;]*'unsafe-eval'/);
        expect(csp, path).toMatch(/frame-ancestors 'none'|frame-ancestors 'self'/);
        expect(csp, path).toMatch(/object-src 'none'/);
        expect(h['x-frame-options'], path).toBe('DENY');
        expect(h['x-content-type-options'], path).toBe('nosniff');
        expect(h['strict-transport-security'] ?? '', path).toMatch(/max-age=\d{7,}/);
        expect(h['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
        expect(h['permissions-policy'] ?? '', path).toContain('camera=()');
        expect(h['x-powered-by'], path).toBeUndefined();
      }
      // Cada respuesta trae un nonce nuevo.
      const n1 = (await web.get('/')).headers()['content-security-policy'];
      const n2 = (await web.get('/')).headers()['content-security-policy'];
      expect(n1).not.toBe(n2);
      await web.dispose();
      evidence('CSP nonce per response, no unsafe-inline/eval, XFO DENY, HSTS, nosniff');
    },
  );

  test(
    'only the read-only careers embed page can be framed by other sites',
    owasp('A05:2021', 'API8:2023'),
    async () => {
      const web = await apiClient({ baseURL: URLS.web, origin: null });
      // Un slug válido cualquiera: las cabeceras no dependen de que la empresa exista.
      const slug = `nobody-${Date.now().toString(36)}`;
      const embed = (await web.get(`/careers/${slug}/embed`)).headers();
      expect(embed['x-frame-options']).toBeUndefined();
      expect(embed['content-security-policy'] ?? '').toContain('frame-ancestors *');
      expect(embed['content-security-policy'] ?? '').toMatch(/script-src[^;]*'nonce-/);
      expect(embed['x-content-type-options']).toBe('nosniff');
      for (const path of [`/careers/${slug}`, `/careers/${slug}/embed/x`, '/login']) {
        const h = (await web.get(path, { maxRedirects: 0 })).headers();
        expect(h['x-frame-options'], path).toBe('DENY');
        expect(h['content-security-policy'] ?? '', path).toContain("frame-ancestors 'none'");
      }
      await web.dispose();
      evidence('frame-ancestors * and no XFO only on /careers/<slug>/embed; DENY everywhere else');
    },
  );

  test(
    'candidate magic-link pages leak no Referer and are not indexed or cached',
    owasp('A05:2021', 'A02:2021'),
    async () => {
      const web = await apiClient({ baseURL: URLS.web, origin: null });
      const res = await web.get(`/i/${'a'.repeat(43)}`, { maxRedirects: 0 });
      const h = res.headers();
      expect(h['referrer-policy']).toBe('no-referrer');
      expect(h['x-robots-tag']).toContain('noindex');
      expect(h['cache-control']).toContain('no-store');
      await web.dispose();
    },
  );

  test(
    'API responses deny framing and content loading, and never reveal the stack',
    owasp('A05:2021', 'API8:2023'),
    async () => {
      const api = await apiClient();
      for (const path of ['/health', '/v1/auth/me', '/v1/does-not-exist']) {
        const res = await api.get(path);
        const h = res.headers();
        expect(h['content-security-policy'] ?? '', path).toContain("default-src 'none'");
        expect(h['content-security-policy'] ?? '', path).toContain("frame-ancestors 'none'");
        expect(h['x-content-type-options'], path).toBe('nosniff');
        expect(h['strict-transport-security'] ?? '', path).toMatch(/max-age=\d+/);
        expect(h['x-powered-by'], path).toBeUndefined();
        expect(h['cache-control'] ?? '', path).toContain('no-store');
        if (res.status() >= 400) expectNoLeak(await res.text());
      }
      await api.dispose();
    },
  );

  test(
    'CORS only allows the own origin (with credentials); foreign origins get nothing',
    owasp('A05:2021', 'API8:2023'),
    async () => {
      const api = await apiClient({ origin: null });
      const preflight = (origin: string) =>
        api.fetch('/v1/auth/me', {
          method: 'OPTIONS',
          headers: {
            origin,
            'access-control-request-method': 'GET',
            'access-control-request-headers': 'content-type',
          },
        });
      const evil = await preflight('https://evil.example');
      // Sin Access-Control-Allow-Origin el navegador bloquea la respuesta (el paquete `cors`
      // manda Allow-Credentials siempre que está configurado, pero sin ACAO no tiene efecto).
      expect(evil.headers()['access-control-allow-origin']).toBeUndefined();
      const nullOrigin = await preflight('null');
      expect(nullOrigin.headers()['access-control-allow-origin']).toBeUndefined();

      const own = await preflight(URLS.web);
      expect(own.headers()['access-control-allow-origin']).toBe(URLS.web);
      expect(own.headers()['access-control-allow-credentials']).toBe('true');

      // Nunca comodín, tampoco en respuestas normales.
      const get = await api.get('/health', { headers: { origin: 'https://evil.example' } });
      expect(get.headers()['access-control-allow-origin']).toBeUndefined();
      await api.dispose();
      evidence(`evil preflight ACAO: none · own: ${URLS.web} + credentials`);
    },
  );

  test(
    'state-changing requests from a foreign or missing Origin are refused (CSRF)',
    owasp('A01:2021', 'A05:2021'),
    async () => {
      const body = {
        data: {
          email: uniqueEmail('csrf'),
          password: 'correct horse battery staple 42',
          name: 'CSRF',
          organizationName: 'CSRF Org',
        },
      };
      const evil = await apiClient({ origin: 'https://evil.example' });
      const foreign = await evil.post('/v1/auth/register', body);
      expect(foreign.status()).toBe(403);
      expectNoLeak(await foreign.text());
      await evil.dispose();

      const none = await apiClient({ origin: null });
      const missing = await none.post('/v1/auth/logout');
      expect(missing.status()).toBe(403);
      await none.dispose();
      evidence(
        `foreign Origin → ${String(foreign.status())}, no Origin → ${String(missing.status())}`,
      );
    },
  );
});
