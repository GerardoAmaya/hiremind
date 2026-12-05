import { randomUUID } from 'node:crypto';
import {
  BRAND_BACKGROUNDS,
  contrastRatio,
  type CareersBrandInput,
  type CareersSettings,
  type PublicCareersPage,
  type PublicJobDetail,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RATE_LIMITS } from '../common/rate-limit/rate-limit.guard.js';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { createJob } from '../test/hiring-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

const BRAND = {
  brandColor: '#0057FF',
  tagline: 'Software contable para pymes de Centroamérica',
  responseSlaDays: 5,
  foundedYear: 2015,
  headquarters: { city: 'San Salvador', country: 'SV' },
  values: [
    { title: 'Claridad', text: 'Decimos lo que pensamos, con datos.' },
    { title: 'Oficio', text: 'Cuidamos los detalles que nadie ve.' },
  ],
  perks: ['Seguro médico', ' seguro médico ', 'Horario flexible'],
  socialLinks: {
    linkedin: 'https://www.linkedin.com/company/brand-org',
    github: 'https://github.com/brand-org',
    x: '',
    instagram: null,
  },
} satisfies CareersBrandInput;

const EMPTY = {
  brandColor: null,
  tagline: null,
  responseSlaDays: null,
  foundedYear: null,
  headquarters: null,
  values: [],
  perks: [],
  socialLinks: {},
} satisfies CareersBrandInput;

async function sql<T = unknown>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query(query, params)).rows as T[]);
}

async function inviteRecruiter(t: TestApp, owner: HttpClient, orgId: string): Promise<HttpClient> {
  const inv = await owner.post(`/v1/orgs/${orgId}/invitations`, {
    email: `recruiter-${randomUUID()}@example.test`,
    role: 'RECRUITER',
  });
  const { devOnlyToken } = (await inv.json()) as { devOnlyToken: string };
  const recruiter = new HttpClient(t.baseUrl);
  await recruiter.post('/v1/invitations/accept', {
    token: devOnlyToken,
    name: 'Recruiter',
    password: STRONG_PASSWORD,
  });
  return recruiter;
}

describe('careers brand layer (phase B, e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let other: Awaited<ReturnType<typeof registerOrg>>;
  let recruiter: HttpClient;
  let anon: HttpClient;
  let orgId: string;
  let otherOrgId: string;
  let slug: string;
  let jobId: string;

  const putBrand = (client: HttpClient, org: string, body: unknown) =>
    client.put(`/v1/orgs/${org}/careers/brand`, body);
  const publicPage = async (s = slug) =>
    (await (await anon.get(`/v1/careers/${s}`)).json()) as PublicCareersPage;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Brand Org');
    other = await registerOrg(t.baseUrl, 'Brand Other');
    orgId = owner.session.organization.id;
    otherOrgId = other.session.organization.id;
    recruiter = await inviteRecruiter(t, owner.client, orgId);
    anon = new HttpClient(t.baseUrl);
    slug = ((await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings)
      .slug;
    const job = await createJob(owner.client, orgId, { title: 'Brand Backend' });
    jobId = job.id;
    expect(
      (await owner.client.post(`/v1/orgs/${orgId}/jobs/${jobId}/publish`, { published: true }))
        .status,
    ).toBe(200);
  });

  afterAll(async () => {
    await t.close();
  });

  it('starts empty: settings and the public page carry no brand (amber)', async () => {
    const settings = (await (
      await owner.client.get(`/v1/orgs/${orgId}/careers`)
    ).json()) as CareersSettings;
    expect(settings.brand).toEqual(EMPTY);
    const page = await publicPage();
    expect(page.organization).toMatchObject({
      tagline: null,
      brand: null,
      responseSlaDays: null,
      foundedYear: null,
      headquarters: null,
      values: [],
      perks: [],
      socialLinks: {},
    });
  });

  it('OWNER saves the brand; the response normalizes color, perks and empty links', async () => {
    const res = await putBrand(owner.client, orgId, BRAND);
    expect(res.status).toBe(200);
    const settings = (await res.json()) as CareersSettings;
    expect(settings.brand).toEqual({
      ...BRAND,
      brandColor: '#0057ff',
      perks: ['Seguro médico', 'Horario flexible'],
      socialLinks: {
        linkedin: 'https://www.linkedin.com/company/brand-org',
        github: 'https://github.com/brand-org',
      },
    });
    // El perfil (fase A) no se toca.
    expect(settings.profile.about).toBeNull();
  });

  it('the public page and the job detail carry AA tokens, never the raw color', async () => {
    const page = await publicPage();
    const org = page.organization;
    expect(org.tagline).toBe(BRAND.tagline);
    expect(org.responseSlaDays).toBe(5);
    expect(org.foundedYear).toBe(2015);
    expect(org.headquarters).toEqual({ city: 'San Salvador', country: 'SV' });
    expect(org.values).toEqual(BRAND.values);
    expect(org.perks).toEqual(['Seguro médico', 'Horario flexible']);
    expect(org.socialLinks).toEqual({
      linkedin: 'https://www.linkedin.com/company/brand-org',
      github: 'https://github.com/brand-org',
    });
    expect(org).not.toHaveProperty('brandColor');
    expect(org.brand).not.toBeNull();
    if (org.brand === null) return;
    for (const theme of ['dark', 'light'] as const) {
      const tokens = org.brand[theme];
      const { page: bg, panel } = BRAND_BACKGROUNDS[theme];
      expect(contrastRatio(tokens.brandText, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.brandText, panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.onBrand, tokens.brand)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.onBrand, tokens.brandHover)).toBeGreaterThanOrEqual(4.5);
    }
    const detail = (await (
      await anon.get(`/v1/careers/${slug}/jobs/${jobId}`)
    ).json()) as PublicJobDetail;
    expect(detail.organization.brand).toEqual(org.brand);
    expect(detail.organization.perks).toEqual(org.perks);
  });

  it('anti-BOLA: RECRUITER gets 403, another org 403, anonymous 401; nothing changes', async () => {
    const body = { ...BRAND, tagline: 'hacked' };
    expect((await putBrand(recruiter, orgId, body)).status).toBe(403);
    expect((await putBrand(other.client, orgId, body)).status).toBe(403);
    expect((await putBrand(anon, orgId, body)).status).toBe(401);
    // Con su propio :orgId la otra empresa solo toca su propia fila.
    expect((await putBrand(other.client, otherOrgId, body)).status).toBe(200);
    expect((await publicPage()).organization.tagline).toBe(BRAND.tagline);
    await putBrand(other.client, otherOrgId, EMPTY);
  });

  it('rejects unknown keys, CSS injection and foreign social hosts (400)', async () => {
    for (const body of [
      { ...BRAND, organizationId: otherOrgId },
      { ...BRAND, brandColor: '#000;}body{display:none' },
      { ...BRAND, brandColor: 'red' },
      { ...BRAND, responseSlaDays: 45 },
      { ...BRAND, foundedYear: new Date().getUTCFullYear() + 1 },
      { ...BRAND, headquarters: { city: '<script>', country: 'SV' } },
      // Una sola letra astral: 2 unidades UTF-16 pero 1 carácter para el CHECK (antes daba 500).
      { ...BRAND, headquarters: { city: '𝔸', country: 'SV' } },
      { ...BRAND, socialLinks: { linkedin: 'https://evil.example/linkedin' } },
      { ...BRAND, socialLinks: { github: 'http://github.com/a' } },
      { ...BRAND, socialLinks: { facebook: 'https://facebook.com/a' } },
      { ...BRAND, values: Array.from({ length: 7 }, () => ({ title: 'a', text: 'b' })) },
    ]) {
      const res = await putBrand(owner.client, orgId, body);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toMatch(/at .*\.(ts|js):\d+/);
    }
  });

  it('the CHECK constraint refuses an unsafe color even past the API', async () => {
    await expect(
      sql(`UPDATE "CareersProfile" SET "brandColor" = $1 WHERE "organizationId" = $2`, [
        '#000;}x',
        orgId,
      ]),
    ).rejects.toThrow(/CareersProfile_brand_check|value too long/);
    await expect(
      sql(`UPDATE "CareersProfile" SET "socialLinks" = $1 WHERE "organizationId" = $2`, [
        JSON.stringify({ linkedin: 'javascript:alert(1)' }),
        orgId,
      ]),
    ).rejects.toThrow(/CareersProfile_brand_check/);
  });

  it('a stored color that cannot reach contrast publishes no tokens (amber)', async () => {
    expect((await putBrand(owner.client, orgId, { ...BRAND, brandColor: '#000000' })).status).toBe(
      200,
    );
    expect((await publicPage()).organization.brand).toBeNull();
    await putBrand(owner.client, orgId, BRAND);
  });

  it('audits the change without the free text', async () => {
    const rows = await sql<{ after: Record<string, unknown> }>(
      `SELECT after FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'careers.brand_updated'
       ORDER BY "createdAt" DESC LIMIT 1`,
      [orgId],
    );
    expect(rows[0]?.after).toMatchObject({
      brandColor: '#0057ff',
      tagline: true,
      values: 2,
      perks: 2,
      socialLinks: ['linkedin', 'github'],
    });
    expect(JSON.stringify(rows[0]?.after)).not.toContain(BRAND.tagline);
  });

  it('PUT with an empty brand clears every field', async () => {
    const res = await putBrand(owner.client, orgId, EMPTY);
    expect(((await res.json()) as CareersSettings).brand).toEqual(EMPTY);
    expect((await publicPage()).organization.brand).toBeNull();
  });

  it('a demo org cannot edit its brand', async () => {
    // Empresa nueva: isDemo se cachea por empresa (nunca cambia en la vida real).
    const demo = await registerOrg(t.baseUrl, 'Brand Demo');
    const demoId = demo.session.organization.id;
    await sql(
      `UPDATE "Organization" SET "isDemo" = true, "demoExpiresAt" = now() + interval '1 day'
       WHERE "id" = $1`,
      [demoId],
    );
    const res = await putBrand(demo.client, demoId, BRAND);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('demo_feature_disabled');
  });
});

describe('careers brand rate limit (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ rateLimiter: new InMemoryRateLimiter() });
  });

  afterAll(async () => {
    await t.close();
  });

  it('limits brand saves per org with 429', async () => {
    const owner = await registerOrg(t.baseUrl, 'Brand Rate Org');
    const orgId = owner.session.organization.id;
    const statuses: number[] = [];
    for (let i = 0; i <= RATE_LIMITS.careersBrand.limit; i += 1) {
      statuses.push((await owner.client.put(`/v1/orgs/${orgId}/careers/brand`, EMPTY)).status);
    }
    expect(statuses.slice(0, RATE_LIMITS.careersBrand.limit).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});
