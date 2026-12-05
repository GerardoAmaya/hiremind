import { expect, request as playwrightRequest, test } from '@playwright/test';
import { URLS } from '../support/env.js';
import { careersLinkFor, minimalPdf, uniqueEmail } from '../support/helpers.js';
import { logoPng } from '../support/images.js';
import { evidence, owasp } from './owasp.js';
import { apiClient, createJob, expectNoLeak, registerOrg, type Org } from './support.js';

/**
 * Página pública de empleos (sin sesión): forma en lista blanca, 404 indistinguible, validación
 * del archivo, respuesta neutra ante duplicados, autorización por objeto en la bandeja y
 * cabeceras de las páginas con token.
 */
const JOB_KEYS = [
  'category',
  'employmentType',
  'excerpt',
  'id',
  'language',
  'level',
  'location',
  'postedAt',
  'process',
  'salary',
  'stack',
  'title',
  'workplaceType',
];
// Marca pública de la empresa: nunca su id, la llave del logo en el bucket ni datos internos.
// Fase B agrega la marca: tokens AA ya derivados (brand), nunca el color crudo (brandColor).
const ORG_KEYS = [
  'about',
  'brand',
  'foundedYear',
  'headquarters',
  'industry',
  'logoVersion',
  'name',
  'perks',
  'responseSlaDays',
  'size',
  'slug',
  'socialLinks',
  'tagline',
  'values',
  'website',
];

function applyMultipart(
  email: string,
  cv: { mimeType: string; buffer: Buffer },
  extra: Record<string, string> = {},
) {
  return {
    name: 'Ana Segura',
    email,
    consent: 'true',
    consentVersion: 'careers-2026-12',
    locale: 'es',
    ...extra,
    cv: { name: 'cv.pdf', ...cv },
  };
}

test.describe('public careers', () => {
  let a: Org;
  let b: Org;
  let jobA: string;
  let hiddenJob: string;

  test.beforeAll(async () => {
    a = await registerOrg('careers-a');
    b = await registerOrg('careers-b');
    jobA = await createJob(a, 'Vacante pública de A');
    hiddenJob = await createJob(a, 'Vacante NO publicada de A');
    const pub = await a.client.post(`/v1/orgs/${a.orgId}/jobs/${jobA}/publish`, {
      data: { published: true },
    });
    expect(pub.status(), await pub.text()).toBe(200);
  });

  test(
    'public endpoints expose a whitelisted shape and answer unknown or hidden with the same 404',
    owasp('API3:2023', 'API1:2023', 'A01:2021'),
    async () => {
      const anon = await apiClient({ origin: null });
      const page = await anon.get(`/v1/careers/${a.slug}`);
      expect(page.status()).toBe(200);
      const body = (await page.json()) as {
        organization: Record<string, unknown>;
        jobs: Record<string, unknown>[];
      };
      expect(Object.keys(body.organization).sort()).toEqual(ORG_KEYS);
      expect(body.jobs.map((j) => j.title)).toEqual(['Vacante pública de A']);
      for (const job of body.jobs) expect(Object.keys(job).sort()).toEqual(JOB_KEYS);
      expect(JSON.stringify(body)).not.toContain(a.orgId);
      expect(body.organization).not.toHaveProperty('brandColor');

      const notFound = [
        `/v1/careers/${a.slug}/jobs/${hiddenJob}`,
        `/v1/careers/no-such-org-zz/jobs/${jobA}`,
        `/v1/careers/${b.slug}/jobs/${jobA}`,
        '/v1/careers/no-such-org-zz',
      ];
      const bodies = new Set<string>();
      for (const path of notFound) {
        const res = await anon.get(path);
        expect(res.status(), path).toBe(404);
        const text = await res.text();
        expectNoLeak(text);
        bodies.add(text);
      }
      expect(bodies.size).toBe(1);
      await anon.dispose();
      evidence(
        'only published+OPEN jobs; org id never exposed; identical 404 for hidden/unknown/cross-org',
      );
    },
  );

  test(
    'apply checks the PDF by magic bytes and MIME, whitelists fields and stays neutral on duplicates',
    owasp('API4:2023', 'A03:2021', 'A04:2021', 'API6:2023'),
    async () => {
      const anon = await apiClient({ origin: URLS.web });
      const path = `/v1/careers/${a.slug}/jobs/${jobA}/applications`;
      const fake = await anon.post(path, {
        multipart: applyMultipart(uniqueEmail('fake'), {
          mimeType: 'application/pdf',
          buffer: Buffer.from('MZ\u0090\u0000 not a pdf'),
        }),
      });
      expect(fake.status()).toBe(415);
      const text = await anon.post(path, {
        multipart: applyMultipart(uniqueEmail('txt'), {
          mimeType: 'text/plain',
          buffer: minimalPdf(),
        }),
      });
      expect(text.status()).toBe(415);
      const extra = await anon.post(path, {
        multipart: applyMultipart(
          uniqueEmail('extra'),
          { mimeType: 'application/pdf', buffer: minimalPdf() },
          { organizationId: b.orgId },
        ),
      });
      expect(extra.status()).toBe(400);
      const ssrf = await anon.post(path, {
        multipart: applyMultipart(
          uniqueEmail('ssrf'),
          { mimeType: 'application/pdf', buffer: minimalPdf() },
          { links: 'http://169.254.169.254/latest/meta-data' },
        ),
      });
      expect(ssrf.status()).toBe(400);

      // Mismo correo dos veces: la misma respuesta neutra (no revela si ya había aplicado).
      const email = uniqueEmail('dup');
      const first = await anon.post(path, {
        multipart: applyMultipart(email, { mimeType: 'application/pdf', buffer: minimalPdf() }),
      });
      const second = await anon.post(path, {
        multipart: applyMultipart(email, { mimeType: 'application/pdf', buffer: minimalPdf() }),
      });
      expect(first.status()).toBe(202);
      expect(second.status()).toBe(202);
      expect(await second.text()).toBe(await first.text());
      await anon.dispose();
      evidence(
        '415 for spoofed PDF and wrong MIME; 400 for unknown field and metadata-IP link; duplicate → identical 202',
      );
    },
  );

  test(
    'the applications inbox is isolated per org (BOLA) and only lists confirmed applications',
    owasp('API1:2023', 'A01:2021', 'API5:2023'),
    async () => {
      const anon = await apiClient({ origin: URLS.web });
      const email = uniqueEmail('confirm');
      const applied = await anon.post(`/v1/careers/${a.slug}/jobs/${jobA}/applications`, {
        multipart: applyMultipart(email, { mimeType: 'application/pdf', buffer: minimalPdf() }),
      });
      expect(applied.status()).toBe(202);
      const pending = await a.client.get(`/v1/orgs/${a.orgId}/applications`);
      const pendingItems = ((await pending.json()) as { items: { email: string }[] }).items;
      expect(pendingItems.some((item) => item.email === email)).toBe(false);

      const mail = await playwrightRequest.newContext();
      const link = await careersLinkFor(mail, email, 'confirm');
      await mail.dispose();
      const token = link.split('#')[1] ?? '';
      const confirmed = await anon.post('/v1/careers/applications/confirm', { data: { token } });
      expect(confirmed.status()).toBe(200);
      const reused = await anon.post('/v1/careers/applications/confirm', { data: { token } });
      expect(reused.status()).toBe(400);

      const list = await a.client.get(`/v1/orgs/${a.orgId}/applications`);
      const items = ((await list.json()) as { items: { id: string; email: string }[] }).items;
      const mine = items.find((item) => item.email === email);
      expect(mine).toBeDefined();
      const id = mine?.id ?? '';

      const attempts = [
        b.client.get(`/v1/orgs/${a.orgId}/applications`),
        b.client.get(`/v1/orgs/${a.orgId}/applications/${id}`),
        b.client.post(`/v1/orgs/${a.orgId}/applications/${id}/review`),
        b.client.post(`/v1/orgs/${a.orgId}/applications/${id}/reject`),
        b.client.post(`/v1/orgs/${a.orgId}/applications/${id}/invite`),
        b.client.get(`/v1/orgs/${b.orgId}/applications/${id}`),
        b.client.post(`/v1/orgs/${a.orgId}/jobs/${jobA}/publish`, { data: { published: false } }),
        anon.get(`/v1/orgs/${a.orgId}/applications`),
      ];
      const codes: number[] = [];
      for (const attempt of attempts) {
        const res = await attempt;
        codes.push(res.status());
        expectNoLeak(await res.text());
      }
      for (const code of codes) expect([401, 403, 404]).toContain(code);
      await anon.dispose();
      evidence(
        `cross-org and anonymous inbox access → ${codes.join(',')}; single-use confirm link`,
      );
    },
  );

  test(
    'careers pages send the nonce CSP, carry no inline styles, and token pages leak nothing',
    owasp('A05:2021', 'A02:2021', 'API8:2023'),
    async () => {
      const web = await apiClient({ baseURL: URLS.web, origin: null });
      for (const path of [`/careers/${a.slug}`, `/careers/${a.slug}/${jobA}`]) {
        const res = await web.get(path);
        expect(res.status(), path).toBe(200);
        const csp = res.headers()['content-security-policy'] ?? '';
        expect(csp, path).toMatch(/script-src[^;]*'nonce-/);
        expect(csp, path).not.toMatch(/style-src[^;]*'unsafe-inline'/);
        const html = await res.text();
        // La CSP bloquea atributos style: el HTML del servidor no debe traer ninguno.
        expect(html, path).not.toMatch(/<[a-z][^>]*\sstyle="/i);
        expect(html, path).not.toContain(a.orgId);
      }
      for (const path of ['/careers/confirm', '/careers/delete']) {
        const res = await web.get(path);
        const h = res.headers();
        expect(h['referrer-policy'], path).toBe('no-referrer');
        expect(h['x-robots-tag'] ?? '', path).toContain('noindex');
        expect(h['cache-control'] ?? '', path).toContain('no-store');
      }
      await web.dispose();
      evidence(
        'nonce CSP without unsafe-inline styles; no style attributes in SSR; token pages no-referrer/noindex/no-store',
      );
    },
  );

  test(
    'branding: owner-only, whitelisted profile, logo checked by bytes and served inert',
    owasp('API1:2023', 'API3:2023', 'API5:2023', 'A03:2021', 'A05:2021'),
    async () => {
      // Otra empresa no toca la marca de A (anti-BOLA): ni perfil ni logo.
      const cross = await b.client.put(`/v1/orgs/${a.orgId}/careers/profile`, {
        data: { about: 'hijack', website: null, size: null, industry: null },
      });
      expect([403, 404]).toContain(cross.status());
      const crossLogo = await b.client.put(`/v1/orgs/${a.orgId}/careers/logo`, {
        multipart: { logo: { name: 'l.png', mimeType: 'image/png', buffer: logoPng() } },
      });
      expect([403, 404]).toContain(crossLogo.status());

      // Lista blanca: claves extra, esquemas peligrosos y puertos fuera.
      const profile = `/v1/orgs/${a.orgId}/careers/profile`;
      for (const data of [
        { about: null, website: 'javascript:alert(1)', size: null, industry: null },
        { about: null, website: 'https://user:pw@evil.example', size: null, industry: null },
        { about: null, website: 'https://evil.example:8443', size: null, industry: null },
        { about: null, website: null, size: 'HUGE', industry: null },
        { about: null, website: null, size: null, industry: null, logoKey: 'other/branding/x.png' },
      ]) {
        const res = await a.client.put(profile, { data });
        expect(res.status(), JSON.stringify(data)).toBe(400);
      }

      // SVG (aunque diga ser PNG) y archivos falsificados: rechazados por bytes mágicos.
      const logoPath = `/v1/orgs/${a.orgId}/careers/logo`;
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
      for (const file of [
        { name: 'x.svg', mimeType: 'image/svg+xml', buffer: svg },
        { name: 'x.png', mimeType: 'image/png', buffer: svg },
        { name: 'x.png', mimeType: 'image/jpeg', buffer: logoPng() },
      ]) {
        const res = await a.client.put(logoPath, { multipart: { logo: file } });
        expect(res.status(), `${file.name} ${file.mimeType}`).toBe(415);
      }
      const ok = await a.client.put(logoPath, {
        multipart: { logo: { name: 'logo.png', mimeType: 'image/png', buffer: logoPng() } },
      });
      expect(ok.status(), await ok.text()).toBe(200);
      expect(await ok.text()).not.toContain('branding/');

      const anon = await apiClient({ origin: null });
      const logo = await anon.get(`/v1/careers/${a.slug}/logo`);
      expect(logo.status()).toBe(200);
      const h = logo.headers();
      expect(h['content-type']).toBe('image/png');
      expect(h['x-content-type-options']).toBe('nosniff');
      expect(h['content-security-policy'] ?? '').toContain("default-src 'none'");
      expect(h['content-security-policy'] ?? '').toContain('sandbox');
      // Metadatos del archivo original fuera.
      expect((await logo.body()).includes(Buffer.from('Secret Person'))).toBe(false);
      // Empresa sin logo y slugs inválidos: el mismo 404.
      expect((await anon.get(`/v1/careers/${b.slug}/logo`)).status()).toBe(404);
      expect((await anon.get('/v1/careers/%3Cscript%3E/logo')).status()).toBe(404);
      await anon.dispose();
      evidence(
        'OWNER-only branding with cross-org 403/404; strict https website; SVG/spoofed logos 415; logo served nosniff + sandbox CSP without metadata',
      );
    },
  );

  test(
    'sitemap lists only published OPEN jobs and validates its query',
    owasp('API3:2023', 'API8:2023', 'A01:2021'),
    async () => {
      const anon = await apiClient({ origin: null });
      const res = await anon.get('/v1/careers-sitemap');
      expect(res.status()).toBe(200);
      const text = await res.text();
      expect(text).toContain(jobA);
      expect(text).not.toContain(hiddenJob);
      expect(text).not.toContain(a.orgId);
      for (const query of ['?page=-1', '?page=abc', '?page=1&extra=1']) {
        expect((await anon.get(`/v1/careers-sitemap${query}`)).status(), query).toBe(400);
      }
      await anon.dispose();
      evidence('sitemap: public rows only, no org ids, strict query whitelist');
    },
  );
});
