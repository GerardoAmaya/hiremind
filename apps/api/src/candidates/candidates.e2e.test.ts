import { AiError } from '@hiremind/ai';
import { CV_MAX_BYTES, type Candidate, type SignedUrl } from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MemoryStorageService } from '../storage/storage.service.js';
import { SAMPLE_PROFILE, tinyPdf } from '../test/fake-ai.js';
import { candidateEmail, createCandidate, cvForm } from '../test/hiring-fixtures.js';
import { pdfWithLinks } from '../test/pdf-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { CV_PROFILE_ATTEMPTS } from './cv-profile.processor.js';

describe('candidates and CV upload (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let path: string;

  const getCandidate = async (id: string): Promise<Candidate> =>
    (await (await owner.client.get(`${path}/${id}`)).json()) as Candidate;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Candidates Org');
    orgId = owner.session.organization.id;
    path = `/v1/orgs/${orgId}/candidates`;
  });

  beforeEach(() => {
    t.ai.reset();
  });

  afterAll(async () => {
    await t.close();
  });

  it('keeps the GitHub and LinkedIn profiles linked inside the CV, without visiting them', async () => {
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
    const pdf = await pdfWithLinks([
      [
        { uri: 'https://www.linkedin.com/in/ana-ejemplo' },
        { uri: 'https://github.com/ana-ejemplo' },
        { uri: 'https://github.com/ana-ejemplo/some-repo' },
        { uri: 'javascript:alert(1)' },
        { uri: 'mailto:ana@example.test' },
      ],
    ]);
    const form = cvForm({ name: 'Ana Enlaces', email: candidateEmail() }, { bytes: pdf });
    const res = await owner.client.upload(`/v1/orgs/${orgId}/candidates`, form);
    expect(res.status).toBe(201);
    const created = (await res.json()) as Candidate;
    expect(created.links).toEqual([]);
    await t.queue.drain();
    const ready = await getCandidate(created.id);
    expect(ready.profileStatus).toBe('READY');
    expect(ready.links).toEqual([
      'https://github.com/ana-ejemplo',
      'https://www.linkedin.com/in/ana-ejemplo',
    ]);
    // Un CV sin hipervínculos deja la lista vacía.
    const plain = await createCandidate(owner.client, orgId, {});
    await t.queue.drain();
    expect((await getCandidate(plain.id)).links).toEqual([]);
  });

  it('stores the CV under a random key and extracts the profile asynchronously', async () => {
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
    const created = await createCandidate(owner.client, orgId, {
      name: 'Ana Ejemplo',
      email: '  Ana.Ejemplo@Example.TEST ',
    });
    expect(created).toMatchObject({
      name: 'Ana Ejemplo',
      email: 'ana.ejemplo@example.test',
      hasCv: true,
      profileStatus: 'PENDING',
      profile: null,
    });
    await t.queue.drain();
    const ready = await getCandidate(created.id);
    expect(ready.profileStatus).toBe('READY');
    expect(ready.profile).toEqual(SAMPLE_PROFILE);
    expect(t.ai.calls).toEqual([{ task: 'cv_profile', organizationId: orgId }]);

    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ cvKey: string; profilePromptRef: string }>(
        'SELECT "cvKey", "profilePromptRef" FROM "Candidate" WHERE id = $1',
        [created.id],
      );
      // Llave generada por el servidor: <org>/candidates/<uuid>.pdf, nada del nombre del archivo.
      expect(rows[0]?.cvKey).toMatch(new RegExp(`^${orgId}/candidates/[0-9a-f-]{36}\\.pdf$`));
      expect(rows[0]?.profilePromptRef).toBe('test-cv-profile@1');
    });
    const storage = t.storage as MemoryStorageService;
    expect([...storage.objects.values()].some((o) => o.contentType === 'application/pdf')).toBe(
      true,
    );
  });

  it('retries transient AI failures with backoff and then succeeds', async () => {
    t.ai.queue(
      'cv_profile',
      () => {
        throw new AiError('provider_unavailable', 'down');
      },
      () => {
        throw new AiError('timeout', 'slow');
      },
    );
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
    const created = await createCandidate(owner.client, orgId);
    await t.queue.drain();
    expect((await getCandidate(created.id)).profileStatus).toBe('READY');
    expect(t.ai.calls).toHaveLength(3);
  });

  it('marks the profile FAILED after the last attempt', async () => {
    t.ai.respond('cv_profile', () => {
      throw new AiError('provider_unavailable', 'down');
    });
    const created = await createCandidate(owner.client, orgId);
    await t.queue.drain();
    expect((await getCandidate(created.id)).profileStatus).toBe('FAILED');
    expect(t.ai.calls).toHaveLength(CV_PROFILE_ATTEMPTS);
  });

  it('does not retry invalid AI output and stores nothing invalid', async () => {
    t.ai.respond('cv_profile', () => ({ headline: 'x', yearsOfExperience: -3 }));
    const created = await createCandidate(owner.client, orgId);
    await t.queue.drain();
    const candidate = await getCandidate(created.id);
    expect(candidate.profileStatus).toBe('FAILED');
    expect(candidate.profile).toBeNull();
    expect(t.ai.calls).toHaveLength(1);
  });

  describe('CV validation', () => {
    it('rejects a file over CV_MAX_BYTES while streaming (413)', async () => {
      const big = new Uint8Array(CV_MAX_BYTES + 1);
      big.set(tinyPdf());
      const res = await owner.client.upload(
        path,
        cvForm({ name: 'Big', email: candidateEmail() }, { bytes: big }),
      );
      expect(res.status).toBe(413);
    });

    it('rejects a non-PDF even with a spoofed content-type and .pdf name (415)', async () => {
      const res = await owner.client.upload(
        path,
        cvForm(
          { name: 'Spoof', email: candidateEmail() },
          {
            bytes: new TextEncoder().encode('<html><script>alert(1)</script></html>'),
            type: 'application/pdf',
            name: 'cv.pdf',
          },
        ),
      );
      expect(res.status).toBe(415);
      expect(await res.json()).toEqual({
        error: 'bad_request',
        message: 'The CV must be a PDF file',
      });
    });

    it('accepts a real PDF regardless of the declared type or name', async () => {
      const res = await owner.client.upload(
        path,
        cvForm(
          { name: 'Odd name', email: candidateEmail() },
          { bytes: tinyPdf(), type: 'application/octet-stream', name: 'resume.bin' },
        ),
      );
      expect(res.status).toBe(201);
    });

    it('accepts a candidate without a cv; requires valid fields and no extra fields', async () => {
      const noFile = await owner.client.upload(
        path,
        cvForm({ name: 'No file', email: candidateEmail() }, null),
      );
      expect(noFile.status).toBe(201);
      const created = (await noFile.json()) as {
        id: string;
        hasCv: boolean;
        profileStatus: string;
      };
      expect(created.hasCv).toBe(false);
      expect(created.profileStatus).toBe('NONE');
      // Sin CV no hay nada que firmar.
      expect((await owner.client.get(`${path}/${created.id}/cv`)).status).toBe(404);
      const badEmail = await owner.client.upload(path, cvForm({ name: 'X', email: 'nope' }));
      expect(badEmail.status).toBe(400);
      const extra = await owner.client.upload(
        path,
        cvForm({ name: 'X', email: candidateEmail(), organizationId: orgId }),
      );
      expect(extra.status).toBe(400);
      // Sin archivo, un cuerpo JSON con los mismos campos válidos crea el candidato sin CV.
      const json = await owner.client.post(path, { name: 'X', email: candidateEmail() });
      expect(json.status).toBe(201);
      const jsonExtra = await owner.client.post(path, {
        name: 'X',
        email: candidateEmail(),
        organizationId: orgId,
      });
      expect(jsonExtra.status).toBe(400);
    });

    it('rejects a second file or another field name', async () => {
      const form = cvForm({ name: 'Two', email: candidateEmail() });
      form.append('cv', new Blob([Buffer.from(tinyPdf())]), 'b.pdf');
      expect((await owner.client.upload(path, form)).status).toBe(400);

      const other = new FormData();
      other.append('name', 'Other');
      other.append('email', candidateEmail());
      other.append('avatar', new Blob([Buffer.from(tinyPdf())]), 'a.pdf');
      expect((await owner.client.upload(path, other)).status).toBe(400);
    });

    it('rejects uploads without a session before reading the body', async () => {
      const anon = new HttpClient(t.baseUrl);
      const res = await anon.upload(path, cvForm({ name: 'Anon', email: candidateEmail() }));
      expect(res.status).toBe(401);
    });

    it('rejects a duplicate email in the same org with 409 and removes the orphan file', async () => {
      const email = candidateEmail();
      await createCandidate(owner.client, orgId, { email });
      const storage = t.storage as MemoryStorageService;
      const before = storage.objects.size;
      const res = await owner.client.upload(path, cvForm({ name: 'Dup', email }));
      expect(res.status).toBe(409);
      expect(storage.objects.size).toBe(before);
    });
  });

  it('returns a signed CV URL that expires in 5 minutes and audits the access', async () => {
    const created = await createCandidate(owner.client, orgId);
    const res = await owner.client.get(`${path}/${created.id}/cv`);
    expect(res.status).toBe(200);
    const signed = (await res.json()) as SignedUrl;
    expect(signed.url).toContain('X-Amz-Expires=300');
    const ttl = new Date(signed.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(290_000);
    expect(ttl).toBeLessThanOrEqual(300_000);
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rowCount } = await pg.query(
        `SELECT 1 FROM "AuditLog" WHERE action = 'candidate.cv_viewed' AND "targetId" = $1`,
        [created.id],
      );
      expect(rowCount).toBe(1);
    });
  });

  it('lists candidates of the org only', async () => {
    const other = await registerOrg(t.baseUrl, 'Other candidates org');
    const theirs = await createCandidate(other.client, other.session.organization.id);
    const { items } = (await (await owner.client.get(path)).json()) as { items: Candidate[] };
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((c) => c.id === theirs.id)).toBe(false);
  });
});
