import { randomUUID } from 'node:crypto';
import {
  CAREERS_CONSENT_VERSION,
  CV_MAX_BYTES,
  applicationListSchema,
  type Application,
  type ApplicationInvited,
  type CareersSettings,
  type Job,
  type PublicCareersPage,
  type PublicJobDetail,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { TurnstileVerifier } from '../demo/turnstile.js';
import type { MemoryStorageService } from '../storage/storage.service.js';
import { SAMPLE_PROFILE, tinyPdf } from '../test/fake-ai.js';
import { createJob, cvForm } from '../test/hiring-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { CareersSweepService } from './careers-sweep.service.js';

/** Turnstile sin red: solo el token 'valid-token' pasa. */
class FakeTurnstile extends TurnstileVerifier {
  readonly calls: string[] = [];
  override verify(_secret: string, token: string): Promise<boolean> {
    this.calls.push(token);
    return Promise.resolve(token === 'valid-token');
  }
}

const TURNSTILE_ENV = { TURNSTILE_SECRET_KEY: 'test-turnstile-secret' };

function applyForm(
  overrides: Record<string, string | null> = {},
  file: { bytes: Uint8Array; type?: string } | null = { bytes: tinyPdf() },
): FormData {
  const fields: Record<string, string> = {};
  const base: Record<string, string | null> = {
    name: 'Ana Aspirante',
    email: `applicant-${randomUUID()}@example.test`,
    links: 'https://github.com/ana\nhttps://ana.dev',
    motivation: 'Me encanta construir APIs.',
    consent: 'true',
    consentVersion: CAREERS_CONSENT_VERSION,
    turnstileToken: 'valid-token',
    locale: 'es',
    ...overrides,
  };
  for (const [key, value] of Object.entries(base)) if (value !== null) fields[key] = value;
  return cvForm(fields, file);
}

/** Token de `${WEB}/careers/confirm#<token>` o `/careers/delete#<token>`. */
function tokenFrom(text: string | undefined, kind: 'confirm' | 'delete'): string {
  const match = new RegExp(`/careers/${kind}#([A-Za-z0-9_-]+)`).exec(text ?? '');
  if (match?.[1] === undefined) throw new Error(`No ${kind} link`);
  return match[1];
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

async function sql(query: string, params: unknown[] = []): Promise<void> {
  await withPg(TEST_DB.migrationUrl, async (pg) => {
    await pg.query(query, params);
  });
}

describe('public careers page and applications (e2e)', () => {
  let t: TestApp;
  let turnstile: FakeTurnstile;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let other: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let slug: string;
  let publicJob: Job;
  let anon: HttpClient;

  const storage = () => t.storage as MemoryStorageService;
  const applyPath = (jobId: string, s = slug) => `/v1/careers/${s}/jobs/${jobId}/applications`;

  async function publish(client: HttpClient, org: string, jobId: string, published = true) {
    return client.post(`/v1/orgs/${org}/jobs/${jobId}/publish`, { published });
  }

  /** Aplica y confirma; devuelve el correo, el token de borrado y la aplicación de la bandeja. */
  async function applyAndConfirm(
    jobId = publicJob.id,
    email = `applicant-${randomUUID()}@example.test`,
  ): Promise<{ email: string; deletionToken: string; application: Application }> {
    const res = await anon.upload(applyPath(jobId), applyForm({ email }));
    expect(res.status).toBe(202);
    const mail = t.email.lastTo(email);
    const confirm = await anon.post('/v1/careers/applications/confirm', {
      token: tokenFrom(mail?.text, 'confirm'),
    });
    expect(confirm.status).toBe(200);
    await t.queue.drain();
    const list = (await (
      await owner.client.get(`/v1/orgs/${orgId}/applications?jobId=${jobId}`)
    ).json()) as { items: Application[] };
    const application = list.items.find((a) => a.email === email);
    if (application === undefined) throw new Error('application not in inbox');
    return { email, deletionToken: tokenFrom(mail?.text, 'delete'), application };
  }

  beforeAll(async () => {
    turnstile = new FakeTurnstile();
    t = await createTestApp({ env: TURNSTILE_ENV, turnstile });
    owner = await registerOrg(t.baseUrl, 'Careers Org');
    other = await registerOrg(t.baseUrl, 'Other Careers Org');
    orgId = owner.session.organization.id;
    anon = new HttpClient(t.baseUrl);
    const settings = (await (
      await owner.client.get(`/v1/orgs/${orgId}/careers`)
    ).json()) as CareersSettings;
    slug = settings.slug;
    publicJob = await createJob(owner.client, orgId, { title: 'Public Backend' });
    expect((await publish(owner.client, orgId, publicJob.id)).status).toBe(200);
  });

  beforeEach(() => {
    t.ai.reset();
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('public pages', () => {
    it('lists only published OPEN jobs with public fields only', async () => {
      const draft = await createJob(owner.client, orgId, { title: 'Hidden Draft' });
      const closed = await createJob(owner.client, orgId, { title: 'Closed One' });
      await publish(owner.client, orgId, closed.id);
      await owner.client.patch(`/v1/orgs/${orgId}/jobs/${closed.id}`, { status: 'CLOSED' });
      const res = await anon.get(`/v1/careers/${slug}`);
      expect(res.status).toBe(200);
      const page = (await res.json()) as PublicCareersPage;
      expect(page.organization).toEqual({
        name: 'Careers Org',
        slug,
        about: null,
        website: null,
        size: null,
        industry: null,
        logoVersion: null,
        // Marca fase B: vacía hasta que la empresa la llene (nunca el color guardado tal cual).
        tagline: null,
        brand: null,
        responseSlaDays: null,
        foundedYear: null,
        headquarters: null,
        values: [],
        perks: [],
        socialLinks: {},
      });
      expect(page.benefitsSummary).toEqual([]);
      const ids = page.jobs.map((j) => j.id);
      expect(ids).toContain(publicJob.id);
      expect(ids).not.toContain(draft.id);
      expect(ids).not.toContain(closed.id);
      const job = page.jobs.find((j) => j.id === publicJob.id);
      expect(Object.keys(job ?? {}).sort()).toEqual(
        [
          'category',
          'excerpt',
          'id',
          'language',
          'level',
          'postedAt',
          'stack',
          'title',
          'workplaceType',
          'employmentType',
          'location',
          'process',
          'salary',
        ].sort(),
      );
      const raw = JSON.stringify(page);
      for (const secret of [
        'weights',
        'Persona',
        'technicalInterview',
        'organizationId',
        'template',
      ]) {
        expect(raw).not.toContain(secret);
      }
    });

    it('returns the same 404 for unknown, unpublished, closed and other-org jobs', async () => {
      const draft = await createJob(owner.client, orgId, { title: 'Draft Detail' });
      const foreign = await createJob(other.client, other.session.organization.id);
      await publish(other.client, other.session.organization.id, foreign.id);
      const paths = [
        `/v1/careers/${slug}/jobs/${randomUUID()}`,
        `/v1/careers/${slug}/jobs/${draft.id}`,
        `/v1/careers/${slug}/jobs/${foreign.id}`,
        `/v1/careers/${slug}/jobs/not-a-uuid`,
        `/v1/careers/no-such-company-zz/jobs/${publicJob.id}`,
        '/v1/careers/no-such-company-zz',
        '/v1/careers/BAD_SLUG!',
      ];
      const bodies = new Set<string>();
      for (const path of paths) {
        const res = await anon.get(path);
        expect(res.status, path).toBe(404);
        bodies.add(await res.text());
      }
      expect(bodies.size).toBe(1);
      const ok = await anon.get(`/v1/careers/${slug}/jobs/${publicJob.id}`);
      const detail = (await ok.json()) as PublicJobDetail;
      expect(detail.job.description).toContain('REST APIs');
      expect(detail.consentVersion).toBe(CAREERS_CONSENT_VERSION);
      expect(JSON.stringify(detail)).not.toContain('weights');
    });

    it('hides suspended and demo organizations', async () => {
      const org = await registerOrg(t.baseUrl, 'Soon Hidden');
      const id = org.session.organization.id;
      const s = ((await (await org.client.get(`/v1/orgs/${id}/careers`)).json()) as CareersSettings)
        .slug;
      expect((await anon.get(`/v1/careers/${s}`)).status).toBe(200);
      await sql('UPDATE "Organization" SET "suspendedAt" = now() WHERE "id" = $1', [id]);
      expect((await anon.get(`/v1/careers/${s}`)).status).toBe(404);
      await sql(
        `UPDATE "Organization" SET "suspendedAt" = NULL, "isDemo" = true, "demoExpiresAt" = now() + interval '1 hour' WHERE "id" = $1`,
        [id],
      );
      expect((await anon.get(`/v1/careers/${s}`)).status).toBe(404);
    });
  });

  describe('publishing and slug settings', () => {
    it('only publishes OPEN jobs and blocks other orgs (anti-BOLA)', async () => {
      const draft = await createJob(owner.client, orgId, { status: 'DRAFT' });
      expect((await publish(owner.client, orgId, draft.id)).status).toBe(409);
      // Otra empresa: por su propia ruta la vacante no existe; por la nuestra, 403.
      expect(
        (await publish(other.client, other.session.organization.id, publicJob.id)).status,
      ).toBe(404);
      expect((await publish(other.client, orgId, publicJob.id, false)).status).toBe(403);
      const job = (await (
        await owner.client.get(`/v1/orgs/${orgId}/jobs/${publicJob.id}`)
      ).json()) as Job;
      expect(job.published).toBe(true);
    });

    it('lets the OWNER change the slug (validated, unique) but not a RECRUITER', async () => {
      const org = await registerOrg(t.baseUrl, 'Slug Org');
      const id = org.session.organization.id;
      const before = (
        (await (await org.client.get(`/v1/orgs/${id}/careers`)).json()) as CareersSettings
      ).slug;
      const fresh = `slug-${randomUUID().slice(0, 8)}`;
      const res = await org.client.put(`/v1/orgs/${id}/careers`, { slug: fresh });
      expect(res.status).toBe(200);
      expect(((await res.json()) as CareersSettings).slug).toBe(fresh);
      expect((await anon.get(`/v1/careers/${fresh}`)).status).toBe(200);
      expect((await anon.get(`/v1/careers/${before}`)).status).toBe(404);
      // Inválidos y en uso.
      for (const bad of ['ab', '-abc', 'abc-', 'a--b', 'Has Spaces', 'x'.repeat(49)]) {
        expect((await org.client.put(`/v1/orgs/${id}/careers`, { slug: bad })).status, bad).toBe(
          400,
        );
      }
      expect((await org.client.put(`/v1/orgs/${id}/careers`, { slug })).status).toBe(409);
      expect(
        (await org.client.put(`/v1/orgs/${id}/careers`, { slug: fresh, extra: 1 })).status,
      ).toBe(400);
      const recruiter = await inviteRecruiter(t, org.client, id);
      expect((await recruiter.get(`/v1/orgs/${id}/careers`)).status).toBe(200);
      expect(
        (await recruiter.put(`/v1/orgs/${id}/careers`, { slug: 'recruiter-slug' })).status,
      ).toBe(403);
      expect(
        (await other.client.put(`/v1/orgs/${id}/careers`, { slug: 'stolen-slug' })).status,
      ).toBe(403);
    });
  });

  describe('apply', () => {
    it('requires a valid Turnstile token', async () => {
      const noToken = await anon.upload(
        applyPath(publicJob.id),
        applyForm({ turnstileToken: null }),
      );
      expect(noToken.status).toBe(400);
      expect(((await noToken.json()) as { error: string }).error).toBe('captcha_failed');
      const bad = await anon.upload(applyPath(publicJob.id), applyForm({ turnstileToken: 'nope' }));
      expect(bad.status).toBe(400);
    });

    it('rejects non-PDF files, wrong MIME types, oversized files and bad fields', async () => {
      const notPdf = await anon.upload(
        applyPath(publicJob.id),
        applyForm({}, { bytes: new TextEncoder().encode('MZ executable') }),
      );
      expect(notPdf.status).toBe(415);
      const wrongMime = await anon.upload(
        applyPath(publicJob.id),
        applyForm({}, { bytes: tinyPdf(), type: 'text/plain' }),
      );
      expect(wrongMime.status).toBe(415);
      const huge = new Uint8Array(CV_MAX_BYTES + 1);
      huge.set(tinyPdf());
      expect(
        (await anon.upload(applyPath(publicJob.id), applyForm({}, { bytes: huge }))).status,
      ).toBe(413);
      expect((await anon.upload(applyPath(publicJob.id), applyForm({}, null))).status).toBe(400);
      for (const overrides of [
        { consent: null },
        { consent: 'false' },
        { consentVersion: 'old' },
        { links: 'javascript:alert(1)' },
        { links: 'http://localhost:8080/admin' },
        { links: 'https://a.dev\nhttps://b.dev\nhttps://c.dev\nhttps://d.dev' },
        { motivation: 'x'.repeat(1001) },
        { email: 'not-an-email' },
        { name: 'A' },
        { extra: 'field' },
      ]) {
        const res = await anon.upload(applyPath(publicJob.id), applyForm(overrides));
        expect(res.status, JSON.stringify(overrides)).toBe(400);
      }
      // Nada de esto dejó archivos ni filas.
      expect(
        [...storage().objects.keys()].filter((k) => k.includes('/applications/')),
      ).toHaveLength(0);
    });

    it('stays invisible to the org until confirmed, and the token is single-use', async () => {
      const email = `Pending-${randomUUID()}@Example.test`;
      const res = await anon.upload(applyPath(publicJob.id), applyForm({ email }));
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ status: 'received' });
      const mail = t.email.lastTo(email.toLowerCase());
      expect(mail?.subject).toContain('Public Backend');
      expect(mail?.text).toContain('/careers/delete#');
      const summary = await (
        await owner.client.get(`/v1/orgs/${orgId}/applications/summary`)
      ).json();
      const list = (await (await owner.client.get(`/v1/orgs/${orgId}/applications`)).json()) as {
        items: Application[];
      };
      expect(list.items.find((a) => a.email === email.toLowerCase())).toBeUndefined();

      const token = tokenFrom(mail?.text, 'confirm');
      const confirmed = await anon.post('/v1/careers/applications/confirm', { token });
      expect(confirmed.status).toBe(200);
      expect(await confirmed.json()).toEqual({
        status: 'confirmed',
        organizationName: 'Careers Org',
        jobTitle: 'Public Backend',
      });
      expect((await anon.post('/v1/careers/applications/confirm', { token })).status).toBe(400);
      await t.queue.drain();

      const after = (await (
        await owner.client.get(`/v1/orgs/${orgId}/applications/summary`)
      ).json()) as { newCount: number };
      expect(after.newCount).toBe((summary as { newCount: number }).newCount + 1);
      const inbox = (await (
        await owner.client.get(`/v1/orgs/${orgId}/applications?status=NEW`)
      ).json()) as { items: Application[] };
      const app = inbox.items.find((a) => a.email === email.toLowerCase());
      expect(app).toMatchObject({
        status: 'NEW',
        name: 'Ana Aspirante',
        links: ['https://github.com/ana', 'https://ana.dev'],
        hasCv: true,
        profileStatus: 'READY',
        profileQueued: false,
        fit: { matchedSkills: ['TypeScript', 'PostgreSQL'], stackSize: 3, seniority: 'match' },
      });
      // El candidato nace de la aplicación y el CV pasó a él (ya no hay copia de la aplicación).
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const { rows } = await pg.query<{ source: string; cvKey: string }>(
          'SELECT "source", "cvKey" FROM "Candidate" WHERE "id" = $1',
          [app?.candidateId],
        );
        expect(rows[0]?.source).toBe('APPLICATION');
        expect(storage().objects.has(rows[0]?.cvKey ?? '')).toBe(true);
      });
      expect(t.ai.calls).toEqual([{ task: 'cv_profile', organizationId: orgId }]);
      // La ficha del candidato muestra los enlaces que dio al aplicar.
      const candidate = (await (
        await owner.client.get(`/v1/orgs/${orgId}/candidates/${app?.candidateId ?? ''}`)
      ).json()) as { links: string[] };
      expect(candidate.links).toEqual(['https://github.com/ana', 'https://ana.dev']);
    });

    it('answers duplicates neutrally: pending re-sends a fresh link, confirmed sends nothing', async () => {
      const email = `dup-${randomUUID()}@example.test`;
      await anon.upload(applyPath(publicJob.id), applyForm({ email }));
      const first = tokenFrom(t.email.lastTo(email)?.text, 'confirm');
      const objectsBefore = storage().objects.size;
      const again = await anon.upload(applyPath(publicJob.id), applyForm({ email, name: 'Otro' }));
      expect(again.status).toBe(202);
      expect(await again.json()).toEqual({ status: 'received' });
      expect(storage().objects.size).toBe(objectsBefore);
      const second = tokenFrom(t.email.lastTo(email)?.text, 'confirm');
      expect(second).not.toBe(first);
      expect((await anon.post('/v1/careers/applications/confirm', { token: first })).status).toBe(
        400,
      );
      expect((await anon.post('/v1/careers/applications/confirm', { token: second })).status).toBe(
        200,
      );
      const sent = t.email.sent.filter((m) => m.to === email).length;
      const third = await anon.upload(applyPath(publicJob.id), applyForm({ email }));
      expect(third.status).toBe(202);
      expect(await third.json()).toEqual({ status: 'received' });
      expect(t.email.sent.filter((m) => m.to === email)).toHaveLength(sent);
    });

    it('rejects expired confirmation links and purges unconfirmed applications with their CV', async () => {
      const email = `expired-${randomUUID()}@example.test`;
      const keysBefore = new Set(storage().objects.keys());
      await anon.upload(applyPath(publicJob.id), applyForm({ email }));
      const token = tokenFrom(t.email.lastTo(email)?.text, 'confirm');
      const key = [...storage().objects.keys()].find((k) => !keysBefore.has(k));
      expect(key).toBeDefined();
      await sql(
        `UPDATE "Application" SET "confirmExpiresAt" = now() - interval '1 minute' WHERE "email" = $1`,
        [email],
      );
      expect((await anon.post('/v1/careers/applications/confirm', { token })).status).toBe(400);
      const result = await t.app.get(CareersSweepService).sweep();
      expect(result.purged).toBeGreaterThanOrEqual(1);
      expect(storage().objects.has(key ?? '')).toBe(false);
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const { rowCount } = await pg.query('SELECT 1 FROM "Application" WHERE "email" = $1', [
          email,
        ]);
        expect(rowCount).toBe(0);
      });
    });

    it('applying to an unpublished or foreign job is a 404 and stores nothing', async () => {
      const draft = await createJob(owner.client, orgId, { title: 'No Apply' });
      const before = storage().objects.size;
      expect((await anon.upload(applyPath(draft.id), applyForm())).status).toBe(404);
      expect(
        (await anon.upload(applyPath(publicJob.id, 'no-such-org-zz'), applyForm())).status,
      ).toBe(404);
      expect(storage().objects.size).toBe(before);
    });
  });

  describe('recruiter inbox', () => {
    it('reviews, rejects and invites through the normal interview flow', async () => {
      const a = await applyAndConfirm();
      const base = `/v1/orgs/${orgId}/applications/${a.application.id}`;
      const reviewed = (await (await owner.client.post(`${base}/review`)).json()) as Application;
      expect(reviewed.status).toBe('REVIEWED');
      const invited = await owner.client.post(`${base}/invite`);
      expect(invited.status).toBe(201);
      const body = (await invited.json()) as ApplicationInvited;
      expect(body.application).toMatchObject({ status: 'INVITED', interviewId: body.interview.id });
      expect(body.interview.devOnlyMagicLink).toContain('/i/');
      expect((await owner.client.post(`${base}/reject`)).status).toBe(409);
      expect((await owner.client.post(`${base}/invite`)).status).toBe(409);

      const b = await applyAndConfirm();
      const rejected = await owner.client.post(
        `/v1/orgs/${orgId}/applications/${b.application.id}/reject`,
      );
      expect(((await rejected.json()) as Application).status).toBe('REJECTED');
      const filtered = (await (
        await owner.client.get(`/v1/orgs/${orgId}/applications?status=REJECTED`)
      ).json()) as { items: Application[] };
      expect(filtered.items.map((x) => x.id)).toContain(b.application.id);
      expect(filtered.items.every((x) => x.status === 'REJECTED')).toBe(true);
      expect(
        (await owner.client.get(`/v1/orgs/${orgId}/applications?status=PENDING_CONFIRMATION`))
          .status,
      ).toBe(400);
      expect((await owner.client.get(`/v1/orgs/${orgId}/applications?jobId=bad`)).status).toBe(400);
    });

    it('flags an archived candidate and invites only after an explicit restore', async () => {
      const a = await applyAndConfirm();
      expect(a.application.candidateArchived).toBe(false);
      const candidateId = a.application.candidateId ?? '';
      const archived = await owner.client.post(
        `/v1/orgs/${orgId}/candidates/${candidateId}/archive`,
      );
      expect(archived.status).toBe(200);
      const base = `/v1/orgs/${orgId}/applications/${a.application.id}`;
      expect(((await (await owner.client.get(base)).json()) as Application).candidateArchived).toBe(
        true,
      );
      // Invitar sin restaurar sigue siendo un 409 controlado: la UI ofrece "Restaurar e invitar".
      const blocked = await owner.client.post(`${base}/invite`);
      expect(blocked.status).toBe(409);
      expect(((await blocked.json()) as { error: string }).error).toBe('candidate_archived');
      expect(
        (await owner.client.post(`/v1/orgs/${orgId}/candidates/${candidateId}/restore`)).status,
      ).toBe(200);
      expect(((await (await owner.client.get(base)).json()) as Application).candidateArchived).toBe(
        false,
      );
      const invited = await owner.client.post(`${base}/invite`);
      expect(invited.status).toBe(201);
      expect(((await invited.json()) as ApplicationInvited).application.status).toBe('INVITED');
    });

    it('never lets another organization read or change applications (anti-BOLA)', async () => {
      const a = await applyAndConfirm();
      const otherOrg = other.session.organization.id;
      // Por la ruta de la empresa dueña: 403 del guard.
      for (const path of ['', '/summary', `/${a.application.id}`]) {
        expect((await other.client.get(`/v1/orgs/${orgId}/applications${path}`)).status).toBe(403);
      }
      for (const action of ['review', 'reject', 'invite']) {
        expect(
          (await other.client.post(`/v1/orgs/${orgId}/applications/${a.application.id}/${action}`))
            .status,
        ).toBe(403);
        // Por su propia ruta el id no existe.
        expect(
          (
            await other.client.post(
              `/v1/orgs/${otherOrg}/applications/${a.application.id}/${action}`,
            )
          ).status,
        ).toBe(404);
      }
      expect(
        (await other.client.get(`/v1/orgs/${otherOrg}/applications/${a.application.id}`)).status,
      ).toBe(404);
      const list = (await (await other.client.get(`/v1/orgs/${otherOrg}/applications`)).json()) as {
        items: Application[];
      };
      expect(list.items.find((x) => x.id === a.application.id)).toBeUndefined();
      // Nada cambió.
      const still = (await (
        await owner.client.get(`/v1/orgs/${orgId}/applications/${a.application.id}`)
      ).json()) as Application;
      expect(still.status).toBe('NEW');
      expect(still.interviewId).toBeNull();
      // Sin sesión: 401.
      expect((await anon.get(`/v1/orgs/${orgId}/applications`)).status).toBe(401);
    });

    it('pages the inbox by confirmation date, composed with the filters', async () => {
      const job = await createJob(owner.client, orgId, { title: 'Paged inbox role' });
      expect((await publish(owner.client, orgId, job.id)).status).toBe(200);
      const confirmed: Application[] = [];
      for (let i = 0; i < 3; i++) confirmed.push((await applyAndConfirm(job.id)).application);
      const base = `/v1/orgs/${orgId}/applications?jobId=${job.id}`;
      const ids: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res: Response = await owner.client.get(
          `${base}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        expect(res.status).toBe(200);
        const page = applicationListSchema.parse(await res.json());
        expect(page.items.length).toBeLessThanOrEqual(1);
        ids.push(...page.items.map((a) => a.id));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== null && pages < 10);
      // La confirmación más nueva primero, cada una una sola vez.
      expect(ids).toEqual(confirmed.map((a) => a.id).reverse());

      // El filtro de estado se combina con la página (la revisada sale de NEW).
      await owner.client.post(`/v1/orgs/${orgId}/applications/${confirmed[0]?.id ?? ''}/review`);
      const fresh = applicationListSchema.parse(
        await (await owner.client.get(`${base}&status=NEW&limit=100`)).json(),
      );
      expect(fresh.items.map((a) => a.id)).toEqual([confirmed[2]?.id, confirmed[1]?.id]);
      expect(fresh.nextCursor).toBeNull();

      // Un cursor de esta bandeja en la otra empresa no trae nada de aquí.
      const first = applicationListSchema.parse(
        await (await owner.client.get(`${base}&limit=1`)).json(),
      );
      const otherOrg = other.session.organization.id;
      const leak = applicationListSchema.parse(
        await (
          await other.client.get(
            `/v1/orgs/${otherOrg}/applications?cursor=${first.nextCursor ?? ''}&limit=100`,
          )
        ).json(),
      );
      expect(leak.items.filter((a) => confirmed.some((c) => c.id === a.id))).toEqual([]);

      for (const bad of ['limit=0', 'limit=101', 'cursor=bad!', 'page=1', 'limit=1&limit=2']) {
        expect((await owner.client.get(`${base}&${bad}`)).status, bad).toBe(400);
      }
    });
  });

  describe('data deletion', () => {
    it('deletes applications, CV and the candidate created only by the application', async () => {
      const a = await applyAndConfirm();
      const res = await anon.post('/v1/careers/applications/delete', { token: a.deletionToken });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ status: 'deletion_scheduled' });
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const apps = await pg.query('SELECT 1 FROM "Application" WHERE "email" = $1', [a.email]);
        const candidates = await pg.query('SELECT 1 FROM "Candidate" WHERE "email" = $1', [
          a.email,
        ]);
        expect(apps.rowCount).toBe(0);
        expect(candidates.rowCount).toBe(0);
      });
      expect(
        (await anon.post('/v1/careers/applications/delete', { token: a.deletionToken })).status,
      ).toBe(400);
    });

    it('keeps the candidate of an interview but purges its CV and schedules the interview purge', async () => {
      const a = await applyAndConfirm();
      await owner.client.post(`/v1/orgs/${orgId}/applications/${a.application.id}/invite`);
      const res = await anon.post('/v1/careers/applications/delete', { token: a.deletionToken });
      expect(res.status).toBe(202);
      await t.queue.drain();
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const { rows } = await pg.query<{ cvKey: string | null; profile: unknown }>(
          'SELECT "cvKey", "profile" FROM "Candidate" WHERE "email" = $1',
          [a.email],
        );
        expect(rows[0]).toEqual({ cvKey: null, profile: null });
        const interviews = await pg.query<{ requested: boolean; purged: boolean }>(
          `SELECT "dataDeletionRequestedAt" IS NOT NULL AS requested, "dataPurgedAt" IS NOT NULL AS purged
           FROM "Interview" i JOIN "Candidate" c ON c."id" = i."candidateId" WHERE c."email" = $1`,
          [a.email],
        );
        expect(interviews.rows[0]).toEqual({ requested: true, purged: true });
      });
    });
  });
});

describe('careers apply: quotas, rate limits and Turnstile configuration (e2e)', () => {
  it('queues the profile without calling AI when the org quota is exhausted (fails closed)', async () => {
    const t = await createTestApp({
      env: { AI_DAILY_CALLS_PER_ORG: 0, CAREERS_TURNSTILE_BYPASS: true },
    });
    try {
      const owner = await registerOrg(t.baseUrl, 'No Quota Org');
      const orgId = owner.session.organization.id;
      const job = await createJob(owner.client, orgId);
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${job.id}/publish`, { published: true });
      const s = (
        (await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings
      ).slug;
      const anon = new HttpClient(t.baseUrl);
      const email = `quota-${randomUUID()}@example.test`;
      await anon.upload(
        `/v1/careers/${s}/jobs/${job.id}/applications`,
        applyForm({ email, turnstileToken: null }),
      );
      const token = tokenFrom(t.email.lastTo(email)?.text, 'confirm');
      expect((await anon.post('/v1/careers/applications/confirm', { token })).status).toBe(200);
      await t.queue.drain();
      const list = (await (await owner.client.get(`/v1/orgs/${orgId}/applications`)).json()) as {
        items: Application[];
      };
      expect(list.items[0]).toMatchObject({
        profileQueued: true,
        profileStatus: 'PENDING',
        profile: null,
      });
      expect(t.ai.calls).toHaveLength(0);
      // El barrido lo reintenta, pero sin cuota sigue en cola.
      await t.app.get(CareersSweepService).sweep();
      expect(t.ai.calls).toHaveLength(0);
    } finally {
      await t.close();
    }
  });

  it('limits confirmation emails per address and applications per IP', async () => {
    const t = await createTestApp({
      env: { CAREERS_TURNSTILE_BYPASS: true },
      rateLimiter: new InMemoryRateLimiter(),
    });
    try {
      const owner = await registerOrg(t.baseUrl, 'Rate Org');
      const orgId = owner.session.organization.id;
      const job = await createJob(owner.client, orgId);
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${job.id}/publish`, { published: true });
      const s = (
        (await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings
      ).slug;
      const anon = new HttpClient(t.baseUrl);
      const email = `rate-${randomUUID()}@example.test`;
      const path = `/v1/careers/${s}/jobs/${job.id}/applications`;
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        statuses.push((await anon.upload(path, applyForm({ email, turnstileToken: null }))).status);
      }
      // Misma respuesta neutra, pero solo 3 correos por dirección y hora.
      expect(statuses).toEqual([202, 202, 202, 202, 202]);
      expect(t.email.sent.filter((m) => m.to === email)).toHaveLength(3);
      // Límite por IP (10 por hora): las siguientes se cortan antes de subir bytes.
      const more: number[] = [];
      for (let i = 0; i < 6; i++) {
        more.push((await anon.upload(path, applyForm({ turnstileToken: null }))).status);
      }
      expect(more.slice(0, 5)).toEqual([202, 202, 202, 202, 202]);
      expect(more[5]).toBe(429);
    } finally {
      await t.close();
    }
  });

  it('refuses applications without a Turnstile secret unless the dev bypass is on', async () => {
    const t = await createTestApp();
    try {
      const owner = await registerOrg(t.baseUrl, 'No Secret Org');
      const orgId = owner.session.organization.id;
      const job = await createJob(owner.client, orgId);
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${job.id}/publish`, { published: true });
      const s = (
        (await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings
      ).slug;
      const res = await new HttpClient(t.baseUrl).upload(
        `/v1/careers/${s}/jobs/${job.id}/applications`,
        applyForm(),
      );
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('captcha_failed');
    } finally {
      await t.close();
    }
  });
});
