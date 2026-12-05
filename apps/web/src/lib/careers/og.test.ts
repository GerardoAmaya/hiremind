import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicJobDetail } from '@hiremind/shared';
import robots from '@/app/robots';
import { EDGE_CLIENT_IP_HEADER, EDGE_SECRET_HEADER } from '@/lib/edge-headers';
import { logoDataUrl } from './og-logo';
import { logoPath } from './posting';

// next/headers solo existe dentro de una petición de Next: se simula.
const incoming = new Headers();
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(incoming) }));
const fetchPublicJob = vi.fn<() => Promise<PublicJobDetail | null>>();
const fetchCareersPage = vi.fn<() => Promise<null>>();
vi.mock('./server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./server')>()),
  fetchPublicJob: () => fetchPublicJob(),
  fetchCareersPage: () => fetchCareersPage(),
}));

const SECRET = 's'.repeat(40);
const SLUG = 'acme-1a2b3c';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

describe('forwardedApiHeaders', () => {
  it('forwards only the visitor IP with the edge secret on Vercel', async () => {
    const { forwardedApiHeaders } = await import('./server');
    const headers = forwardedApiHeaders('203.0.113.7', {
      EDGE_PROXY_SECRET: SECRET,
      VERCEL: '1',
    });
    expect(headers.get(EDGE_SECRET_HEADER)).toBe(SECRET);
    expect(headers.get(EDGE_CLIENT_IP_HEADER)).toBe('203.0.113.7');
    expect(headers.has('x-real-ip')).toBe(false);
    expect([...headers.keys()].sort()).toEqual([EDGE_CLIENT_IP_HEADER, EDGE_SECRET_HEADER].sort());
  });

  it('adds nothing outside Vercel or without a valid secret', async () => {
    const { forwardedApiHeaders } = await import('./server');
    expect([...forwardedApiHeaders('203.0.113.7', { EDGE_PROXY_SECRET: SECRET }).keys()]).toEqual(
      [],
    );
    expect([
      ...forwardedApiHeaders('203.0.113.7', { EDGE_PROXY_SECRET: 'short', VERCEL: '1' }).keys(),
    ]).toEqual([]);
  });
});

describe('logoDataUrl', () => {
  it('downloads from our API with the forwarded visitor headers', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } })),
    );
    const headers = new Headers({
      [EDGE_SECRET_HEADER]: SECRET,
      [EDGE_CLIENT_IP_HEADER]: '203.0.113.7',
    });
    const url = await logoDataUrl(SLUG, 'abcdef1234', {
      headers,
      apiUrl: 'https://api.hiremind.test/',
      fetchImpl,
    });
    expect(url).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
    const [target, init] = fetchImpl.mock.calls[0] ?? [];
    expect(target).toBe(`https://api.hiremind.test/v1/careers/${SLUG}/logo?v=abcdef1234`);
    const sent = new Headers(init?.headers);
    expect(sent.get(EDGE_SECRET_HEADER)).toBe(SECRET);
    expect(sent.get(EDGE_CLIENT_IP_HEADER)).toBe('203.0.113.7');
  });

  it('returns null for a rate-limited answer, a non-image type or an invalid slug', async () => {
    const options = (response: Response) => ({
      headers: new Headers(),
      apiUrl: 'https://api.hiremind.test',
      fetchImpl: vi.fn<typeof fetch>(() => Promise.resolve(response)),
    });
    expect(
      await logoDataUrl(SLUG, 'abcdef1234', options(new Response(null, { status: 429 }))),
    ).toBeNull();
    expect(
      await logoDataUrl(
        SLUG,
        'abcdef1234',
        options(new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })),
      ),
    ).toBeNull();
    const never = options(new Response(PNG, { headers: { 'content-type': 'image/png' } }));
    expect(await logoDataUrl('../../admin', 'abcdef1234', never)).toBeNull();
    expect(never.fetchImpl).not.toHaveBeenCalled();
  });
});

describe('OG image routes', () => {
  beforeEach(() => {
    fetchPublicJob.mockReset();
    fetchCareersPage.mockReset();
  });

  it('answer 404 for a job that is not public (unpublished, closed or unknown)', async () => {
    fetchPublicJob.mockResolvedValue(null);
    const { ogRouteResponse, renderJobOgImage } = await import('./og-routes');
    const res = await ogRouteResponse('es', (locale) =>
      renderJobOgImage(SLUG, '00000000-0000-4000-8000-000000000001', locale),
    );
    expect(res.status).toBe(404);
    expect(fetchPublicJob).toHaveBeenCalledOnce();
  });

  it('answer 404 for a company without a public page', async () => {
    fetchCareersPage.mockResolvedValue(null);
    const { ogRouteResponse, renderOrgOgImage } = await import('./og-routes');
    const res = await ogRouteResponse('en', (locale) => renderOrgOgImage(SLUG, locale));
    expect(res.status).toBe(404);
  });

  it('only accept a whitelisted locale in the URL (nothing is rendered otherwise)', async () => {
    const { ogRouteResponse } = await import('./og-routes');
    const render = vi.fn(() => Promise.resolve(null));
    for (const locale of ['fr', '../es', 'ES', '']) {
      expect((await ogRouteResponse(locale, render)).status).toBe(404);
    }
    expect(render).not.toHaveBeenCalled();
  });

  it('link one localized card for both openGraph and twitter', async () => {
    const { ogImages } = await import('./og-routes');
    const images = ogImages(`/careers/${SLUG}`, 'en', 'Open roles at Acme');
    expect(images.openGraph.images).toEqual([
      {
        url: `/careers/${SLUG}/og/en`,
        alt: 'Open roles at Acme',
        width: 1200,
        height: 630,
        type: 'image/png',
      },
    ]);
    expect(images.twitter.images).toEqual([
      { url: `/careers/${SLUG}/og/en`, alt: 'Open roles at Acme' },
    ]);
  });
});

describe('robots.txt', () => {
  // Regla de Google: gana la coincidencia más larga; con empate, Allow. "*" es comodín.
  function allowed(path: string): boolean {
    const [rule] = [robots().rules].flat();
    const list = (value: string | string[] | undefined) => [value ?? []].flat();
    const matches = (pattern: string) =>
      new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}`).test(
        path,
      );
    const best = (patterns: string[]) =>
      Math.max(-1, ...patterns.filter(matches).map((pattern) => pattern.length));
    return best(list(rule?.allow)) >= best(list(rule?.disallow));
  }

  it('keeps the whole API out of crawlers (no JobPosting logo exception) and careers in', () => {
    const logo = logoPath(SLUG, 'abcdef1234');
    expect(logo).not.toBeNull();
    expect(allowed(logo ?? '')).toBe(false);
    expect(allowed(`/careers/${SLUG}`)).toBe(true);
    expect(allowed('/api/v1/careers/acme-1a2b3c')).toBe(false);
    expect(allowed('/api/v1/orgs/x/jobs')).toBe(false);
    expect(allowed('/app/jobs')).toBe(false);
  });
});
