import { randomUUID } from 'node:crypto';
import {
  LOGO_MAX_BYTES,
  type CareersSettings,
  type CareersSitemapPage,
  type Job,
  type JobPatch,
  type PublicCareersPage,
  type PublicJobDetail,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MemoryStorageService } from '../storage/storage.service.js';
import { pngBytes, pngChunk } from '../test/image-fixtures.js';
import { createJob } from '../test/hiring-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

const POSTING = {
  workplaceType: 'HYBRID',
  employmentType: 'FULL_TIME',
  location: { country: 'SV', city: 'San Salvador' },
  salary: { min: 1800, max: 2600, currency: 'USD', period: 'MONTH' },
  showSalary: false,
  responsibilities: ['Diseñar y mantener APIs REST', 'Revisar código del equipo'],
  requirements: ['3 años con Node.js', 'SQL sólido'],
  benefits: ['Seguro médico', 'Horario flexible'],
} satisfies JobPatch;

async function sql(query: string, params: unknown[] = []): Promise<void> {
  await withPg(TEST_DB.migrationUrl, async (pg) => {
    await pg.query(query, params);
  });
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

function logoForm(bytes: Uint8Array, type: string, name = 'logo.png'): FormData {
  const form = new FormData();
  form.append('logo', new Blob([Buffer.from(bytes)], { type }), name);
  return form;
}

describe('careers polish: posting data, branding and sitemap (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let other: Awaited<ReturnType<typeof registerOrg>>;
  let recruiter: HttpClient;
  let orgId: string;
  let otherOrgId: string;
  let slug: string;
  let anon: HttpClient;
  let job: Job;

  const storage = () => t.storage as MemoryStorageService;
  const putLogo = (client: HttpClient, org: string, form: FormData) =>
    client.request('PUT', `/v1/orgs/${org}/careers/logo`, undefined, undefined, form);
  const publish = (client: HttpClient, org: string, jobId: string, published = true) =>
    client.post(`/v1/orgs/${org}/jobs/${jobId}/publish`, { published });

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Polish Org');
    other = await registerOrg(t.baseUrl, 'Polish Other');
    orgId = owner.session.organization.id;
    otherOrgId = other.session.organization.id;
    recruiter = await inviteRecruiter(t, owner.client, orgId);
    anon = new HttpClient(t.baseUrl);
    const settings = (await (
      await owner.client.get(`/v1/orgs/${orgId}/careers`)
    ).json()) as CareersSettings;
    slug = settings.slug;
    job = await createJob(owner.client, orgId, { title: 'Polished Backend', ...POSTING });
    expect((await publish(owner.client, orgId, job.id)).status).toBe(200);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('job posting data', () => {
    it('stores and returns the posting fields to the company', () => {
      expect(job).toMatchObject(POSTING);
    });

    it('PATCH only touches the posting fields sent; RECRUITER can edit', async () => {
      const res = await recruiter.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
        workplaceType: 'REMOTE',
        benefits: ['Equipo de trabajo'],
      });
      expect(res.status).toBe(200);
      const updated = (await res.json()) as Job;
      expect(updated.workplaceType).toBe('REMOTE');
      expect(updated.benefits).toEqual(['Equipo de trabajo']);
      expect(updated.salary).toEqual(POSTING.salary);
      expect(updated.requirements).toEqual(POSTING.requirements);
      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
        workplaceType: POSTING.workplaceType,
        benefits: POSTING.benefits,
      });
    });

    it('anti-BOLA: another org cannot read or edit the job (404/403), even with posting fields', async () => {
      const patch = await other.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, {
        showSalary: true,
      });
      expect([403, 404]).toContain(patch.status);
      const viaOwnOrg = await other.client.patch(`/v1/orgs/${otherOrgId}/jobs/${job.id}`, {
        showSalary: true,
      });
      expect(viaOwnOrg.status).toBe(404);
      const fresh = (await (
        await owner.client.get(`/v1/orgs/${orgId}/jobs/${job.id}`)
      ).json()) as Job;
      expect(fresh.showSalary).toBe(false);
    });

    it('rejects invalid posting input with 400 (whitelist)', async () => {
      for (const body of [
        { location: { country: 'ZZ', city: null } },
        { location: { country: 'SV', city: '<img src=x onerror=alert(1)>' } },
        { salary: { min: 5, max: 1, currency: 'USD', period: 'MONTH' } },
        { salary: { min: 1, max: 5, currency: 'DOGE', period: 'MONTH' } },
        { workplaceType: 'MARS' },
        { responsibilities: Array.from({ length: 13 }, (_, i) => `Item ${String(i)}`) },
        { benefits: ['ok', 'x'.repeat(201)] },
      ]) {
        const res = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it('showSalary without a salary stays false', async () => {
      const bare = await createJob(owner.client, orgId, { title: 'No salary', showSalary: true });
      expect(bare.showSalary).toBe(false);
      const res = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${bare.id}`, {
        showSalary: true,
      });
      expect(((await res.json()) as Job).showSalary).toBe(false);
    });
  });

  describe('public exposure', () => {
    it('shows modality, type and location on the list, never the salary', async () => {
      const page = (await (await anon.get(`/v1/careers/${slug}`)).json()) as PublicCareersPage;
      const summary = page.jobs.find((j) => j.id === job.id);
      expect(summary).toMatchObject({
        workplaceType: 'HYBRID',
        employmentType: 'FULL_TIME',
        location: { country: 'SV', city: 'San Salvador' },
      });
      const raw = JSON.stringify(page);
      expect(raw).not.toContain('1800');
      expect(raw).not.toContain('salary');
      expect(raw).not.toContain('showSalary');
    });

    it('hides the salary on the detail until showSalary is set', async () => {
      const hidden = (await (
        await anon.get(`/v1/careers/${slug}/jobs/${job.id}`)
      ).json()) as PublicJobDetail;
      expect(hidden.job.salary).toBeNull();
      expect(JSON.stringify(hidden)).not.toContain('2600');
      expect(hidden.job.responsibilities).toEqual(POSTING.responsibilities);
      expect(hidden.job.requirements).toEqual(POSTING.requirements);
      expect(hidden.job.benefits).toEqual(POSTING.benefits);
      expect('showSalary' in hidden.job).toBe(false);

      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, { showSalary: true });
      const shown = (await (
        await anon.get(`/v1/careers/${slug}/jobs/${job.id}`)
      ).json()) as PublicJobDetail;
      expect(shown.job.salary).toEqual(POSTING.salary);
      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${job.id}`, { showSalary: false });
    });

    it('an unpublished job with posting data stays invisible', async () => {
      const draft = await createJob(owner.client, orgId, {
        title: 'Secret posting',
        ...POSTING,
        showSalary: true,
      });
      expect((await anon.get(`/v1/careers/${slug}/jobs/${draft.id}`)).status).toBe(404);
      const raw = await (await anon.get(`/v1/careers/${slug}`)).text();
      expect(raw).not.toContain(draft.id);
      expect(raw).not.toContain('Secret posting');
    });
  });

  describe('branding', () => {
    const profile = {
      about: 'Construimos software contable para pymes de Centroamérica.',
      website: 'https://polish.example.com',
      size: 'SIZE_51_200',
      industry: 'Fintech',
    };

    it('OWNER edits the profile and the public page shows it', async () => {
      const res = await owner.client.put(`/v1/orgs/${orgId}/careers/profile`, profile);
      expect(res.status).toBe(200);
      const settings = (await res.json()) as CareersSettings;
      expect(settings.profile).toEqual({ ...profile, logoVersion: null });
      const page = (await (await anon.get(`/v1/careers/${slug}`)).json()) as PublicCareersPage;
      expect(page.organization).toMatchObject(profile);
    });

    it('RECRUITER and other orgs cannot edit the branding (403)', async () => {
      const body = { ...profile, about: 'hacked' };
      expect((await recruiter.put(`/v1/orgs/${orgId}/careers/profile`, body)).status).toBe(403);
      expect((await other.client.put(`/v1/orgs/${orgId}/careers/profile`, body)).status).toBe(403);
      expect((await anon.put(`/v1/orgs/${orgId}/careers/profile`, body)).status).toBe(401);
      const png = pngBytes(64, 64);
      expect((await putLogo(recruiter, orgId, logoForm(png, 'image/png'))).status).toBe(403);
      expect((await putLogo(other.client, orgId, logoForm(png, 'image/png'))).status).toBe(403);
      expect((await recruiter.request('DELETE', `/v1/orgs/${orgId}/careers/logo`)).status).toBe(
        403,
      );
      const page = (await (await anon.get(`/v1/careers/${slug}`)).json()) as PublicCareersPage;
      expect(page.organization.about).toBe(profile.about);
    });

    it('rejects a non-https website and unknown keys (400)', async () => {
      for (const body of [
        { ...profile, website: 'javascript:alert(1)' },
        { ...profile, website: 'http://polish.example.com' },
        { ...profile, logoKey: 'other-org/branding/x.png' },
      ]) {
        expect((await owner.client.put(`/v1/orgs/${orgId}/careers/profile`, body)).status).toBe(
          400,
        );
      }
    });

    it('uploads a logo, strips metadata and serves it same-origin with safe headers', async () => {
      const input = pngBytes(96, 96, {
        extraChunks: [pngChunk('tEXt', Buffer.from('Author\u0000owner@example.com', 'latin1'))],
        trailing: Buffer.from('<script>alert(1)</script>'),
      });
      const res = await putLogo(owner.client, orgId, logoForm(input, 'image/png'));
      expect(res.status).toBe(200);
      const settings = (await res.json()) as CareersSettings;
      expect(settings.profile.logoVersion).toMatch(/^[a-z0-9]{8,32}$/);
      const stored = [...storage().objects.keys()].filter((k) =>
        k.startsWith(`${orgId}/branding/`),
      );
      expect(stored).toHaveLength(1);

      const logo = await anon.get(
        `/v1/careers/${slug}/logo?v=${settings.profile.logoVersion ?? ''}`,
      );
      expect(logo.status).toBe(200);
      expect(logo.headers.get('content-type')).toBe('image/png');
      expect(logo.headers.get('x-content-type-options')).toBe('nosniff');
      expect(logo.headers.get('content-security-policy')).toContain('sandbox');
      expect(logo.headers.get('cache-control')).toContain('public');
      const body = Buffer.from(await logo.arrayBuffer()).toString('latin1');
      expect(body).not.toContain('owner@example.com');
      expect(body).not.toContain('<script>');

      // Reemplazo: el anterior se borra de R2.
      const again = await putLogo(owner.client, orgId, logoForm(pngBytes(64, 64), 'image/png'));
      expect(again.status).toBe(200);
      const after = [...storage().objects.keys()].filter((k) => k.startsWith(`${orgId}/branding/`));
      expect(after).toHaveLength(1);
      expect(after[0]).not.toBe(stored[0]);
    });

    it('rejects SVG, spoofed types, oversized and tiny logos', async () => {
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
      expect(
        (await putLogo(owner.client, orgId, logoForm(svg, 'image/svg+xml', 'a.svg'))).status,
      ).toBe(415);
      expect((await putLogo(owner.client, orgId, logoForm(svg, 'image/png'))).status).toBe(415);
      const big = Buffer.concat([pngBytes(64, 64), Buffer.alloc(LOGO_MAX_BYTES)]);
      expect((await putLogo(owner.client, orgId, logoForm(big, 'image/png'))).status).toBe(413);
      expect(
        (await putLogo(owner.client, orgId, logoForm(pngBytes(8, 8), 'image/png'))).status,
      ).toBe(422);
      expect((await putLogo(owner.client, orgId, new FormData())).status).toBe(400);
    });

    it('the logo of a suspended org is not served; deleting the logo removes it', async () => {
      await sql('UPDATE "Organization" SET "suspendedAt" = now() WHERE "id" = $1', [orgId]);
      expect((await anon.get(`/v1/careers/${slug}/logo`)).status).toBe(404);
      await sql('UPDATE "Organization" SET "suspendedAt" = NULL WHERE "id" = $1', [orgId]);
      expect((await anon.get(`/v1/careers/${slug}/logo`)).status).toBe(200);

      const res = await owner.client.request('DELETE', `/v1/orgs/${orgId}/careers/logo`);
      expect(res.status).toBe(200);
      expect(((await res.json()) as CareersSettings).profile.logoVersion).toBeNull();
      expect((await anon.get(`/v1/careers/${slug}/logo`)).status).toBe(404);
      expect([...storage().objects.keys()].some((k) => k.startsWith(`${orgId}/branding/`))).toBe(
        false,
      );
    });
  });

  describe('sitemap', () => {
    it('lists published OPEN jobs and their org page only, once', async () => {
      await createJob(owner.client, orgId, { title: 'Sitemap draft' });
      await createJob(owner.client, orgId, { title: 'Sitemap unpublished' });
      const closed = await createJob(owner.client, orgId, { title: 'Sitemap closed' });
      await publish(owner.client, orgId, closed.id);
      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${closed.id}`, { status: 'CLOSED' });
      const second = await createJob(owner.client, orgId, { title: 'Sitemap second' });
      await publish(owner.client, orgId, second.id);

      const res = await anon.get('/v1/careers-sitemap');
      expect(res.status).toBe(200);
      const sitemap = (await res.json()) as CareersSitemapPage;
      expect(sitemap.page).toBe(0);
      expect(sitemap.pageCount).toBeGreaterThanOrEqual(1);
      const mine = sitemap.jobs.filter((j) => j.slug === slug).map((j) => j.jobId);
      expect(mine.sort()).toEqual([job.id, second.id].sort());
      expect(sitemap.orgs.filter((o) => o.slug === slug)).toHaveLength(1);
      // Solo slug, id y fecha.
      expect(Object.keys(sitemap.jobs[0] ?? {}).sort()).toEqual(['jobId', 'lastModified', 'slug']);
    });

    it('never lists suspended or demo orgs', async () => {
      const otherJob = await createJob(other.client, otherOrgId, { title: 'Other public' });
      await publish(other.client, otherOrgId, otherJob.id);
      const otherSlug = (
        (await (await other.client.get(`/v1/orgs/${otherOrgId}/careers`)).json()) as CareersSettings
      ).slug;
      const list = async () =>
        ((await (await anon.get('/v1/careers-sitemap')).json()) as CareersSitemapPage).jobs.map(
          (j) => j.jobId,
        );
      expect(await list()).toContain(otherJob.id);
      await sql('UPDATE "Organization" SET "suspendedAt" = now() WHERE "id" = $1', [otherOrgId]);
      expect(await list()).not.toContain(otherJob.id);
      await sql(
        `UPDATE "Organization" SET "suspendedAt" = NULL, "isDemo" = true,
          "demoExpiresAt" = now() + interval '1 day' WHERE "id" = $1`,
        [otherOrgId],
      );
      const page = (await (await anon.get('/v1/careers-sitemap')).json()) as CareersSitemapPage;
      expect(page.jobs.map((j) => j.jobId)).not.toContain(otherJob.id);
      expect(page.orgs.map((o) => o.slug)).not.toContain(otherSlug);
      await sql(
        'UPDATE "Organization" SET "isDemo" = false, "demoExpiresAt" = NULL WHERE "id" = $1',
        [otherOrgId],
      );
    });

    it('validates the page query and returns empty pages past the end', async () => {
      expect((await anon.get('/v1/careers-sitemap?page=-1')).status).toBe(400);
      expect((await anon.get('/v1/careers-sitemap?page=abc')).status).toBe(400);
      expect((await anon.get('/v1/careers-sitemap?page=1&x=1')).status).toBe(400);
      const far = (await (
        await anon.get('/v1/careers-sitemap?page=9999')
      ).json()) as CareersSitemapPage;
      expect(far.jobs).toEqual([]);
      expect(far.orgs).toEqual([]);
    });
  });
});
