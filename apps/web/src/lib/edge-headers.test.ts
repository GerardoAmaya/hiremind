import { describe, expect, it } from 'vitest';
import { apiRequestHeaders } from './edge-headers';

const SECRET = 'edge-secret-for-tests-with-32-plus-chars';

function browserRequest(extra: Record<string, string> = {}) {
  return new Headers({
    cookie: 'hm_session=abc',
    'x-real-ip': '198.51.100.20',
    'x-forwarded-for': '6.6.6.6, 198.51.100.20',
    ...extra,
  });
}

describe('apiRequestHeaders', () => {
  it('strips every client-supplied x-hm-* header', () => {
    const incoming = browserRequest({
      'x-hm-edge': 'forged',
      'X-HM-Client-IP': '6.6.6.6',
      'x-hm-anything': 'x',
    });
    const out = apiRequestHeaders(incoming, { secret: undefined, onVercel: true });
    expect([...out.keys()].filter((k) => k.startsWith('x-hm-'))).toEqual([]);
    // El resto pasa intacto (cookies de sesión incluidas).
    expect(out.get('cookie')).toBe('hm_session=abc');
  });

  it('replaces forged headers with the secret and the IP Vercel saw', () => {
    const incoming = browserRequest({ 'x-hm-edge': 'forged', 'x-hm-client-ip': '6.6.6.6' });
    const out = apiRequestHeaders(incoming, { secret: SECRET, onVercel: true });
    expect(out.get('x-hm-edge')).toBe(SECRET);
    // De x-real-ip (lo sobrescribe Vercel), nunca de la primera entrada de X-Forwarded-For.
    expect(out.get('x-hm-client-ip')).toBe('198.51.100.20');
  });

  it('adds nothing without a usable secret, off Vercel, or without x-real-ip', () => {
    const cases = [
      apiRequestHeaders(browserRequest(), { secret: undefined, onVercel: true }),
      apiRequestHeaders(browserRequest(), { secret: 'short', onVercel: true }),
      apiRequestHeaders(browserRequest(), { secret: SECRET, onVercel: false }),
      apiRequestHeaders(new Headers({ 'x-hm-client-ip': '6.6.6.6' }), {
        secret: SECRET,
        onVercel: true,
      }),
    ];
    for (const out of cases) {
      expect(out.has('x-hm-edge')).toBe(false);
      expect(out.has('x-hm-client-ip')).toBe(false);
    }
  });
});
