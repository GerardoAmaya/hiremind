import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { interviewDetailSchema, type Interview } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createCandidate,
  createInterview,
  createJob,
  tokenFromLink,
} from '../test/hiring-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  TEST_ORIGIN,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

describe('interviews (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let path: string;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Interviews Org');
    orgId = owner.session.organization.id;
    path = `/v1/orgs/${orgId}/interviews`;
  });

  afterAll(async () => {
    await t.close();
  });

  it('creates an INVITED interview, stores only the link hash and emails the link', async () => {
    const job = await createJob(owner.client, orgId, { language: 'en', title: 'Platform Dev' });
    const candidate = await createCandidate(owner.client, orgId, { name: 'Bruno <b>Test</b>' });
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    expect(interview).toMatchObject({
      jobId: job.id,
      candidateId: candidate.id,
      jobTitle: 'Platform Dev',
      candidateName: 'Bruno <b>Test</b>',
      status: 'INVITED',
      consentedAt: null,
    });
    const token = tokenFromLink(interview.devOnlyMagicLink);
    expect(interview.devOnlyMagicLink).toBe(`${TEST_ORIGIN}/i/${token}`);
    // 32 bytes en base64url.
    expect(token).toHaveLength(43);
    const ttlDays = (new Date(interview.linkExpiresAt).getTime() - Date.now()) / 86_400_000;
    expect(ttlDays).toBeGreaterThan(6.9);
    expect(ttlDays).toBeLessThanOrEqual(7);

    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ magicLinkHash: string }>(
        'SELECT "magicLinkHash" FROM "Interview" WHERE id = $1',
        [interview.id],
      );
      expect(rows[0]?.magicLinkHash).toBe(sha256(token));
      // El token en claro no aparece en ninguna tabla (ni en la auditoría).
      const leak = await pg.query(
        `SELECT 1 FROM "AuditLog" WHERE "after"::text LIKE $1 OR "before"::text LIKE $1`,
        [`%${token}%`],
      );
      expect(leak.rowCount).toBe(0);
      const audit = await pg.query(
        `SELECT 1 FROM "AuditLog" WHERE action = 'interview.created' AND "targetId" = $1`,
        [interview.id],
      );
      expect(audit.rowCount).toBe(1);
    });

    const mail = t.email.lastTo(candidate.email);
    expect(mail?.subject).toBe('Your interview for Platform Dev at Interviews Org');
    expect(mail?.text).toContain(`${TEST_ORIGIN}/i/${token}`);
    expect(mail?.html).toContain('Bruno &lt;b&gt;Test&lt;/b&gt;');
    expect(mail?.html).not.toContain('<b>Test</b>');
    expect(mail?.html).not.toMatch(/<img/i);
  });

  it('sends the invitation in the job language (es)', async () => {
    const job = await createJob(owner.client, orgId, { language: 'es', title: 'Dev Backend' });
    const candidate = await createCandidate(owner.client, orgId);
    await createInterview(owner.client, orgId, job.id, candidate.id);
    expect(t.email.lastTo(candidate.email)?.subject).toBe(
      'Tu entrevista para Dev Backend en Interviews Org',
    );
  });

  it('requires an OPEN job and refuses a duplicate active interview', async () => {
    const draft = await createJob(owner.client, orgId, { status: 'DRAFT' });
    const candidate = await createCandidate(owner.client, orgId);
    const res = await owner.client.post(path, { jobId: draft.id, candidateId: candidate.id });
    expect(res.status).toBe(409);

    const open = await createJob(owner.client, orgId);
    await createInterview(owner.client, orgId, open.id, candidate.id);
    const dup = await owner.client.post(path, { jobId: open.id, candidateId: candidate.id });
    expect(dup.status).toBe(409);
  });

  it('404s for jobs or candidates that do not exist in the org', async () => {
    const job = await createJob(owner.client, orgId);
    const res = await owner.client.post(path, {
      jobId: job.id,
      candidateId: '00000000-0000-7000-8000-0000000000aa',
    });
    expect(res.status).toBe(404);
  });

  it('cancels through the state machine and refuses to cancel twice', async () => {
    const job = await createJob(owner.client, orgId);
    const candidate = await createCandidate(owner.client, orgId);
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    const res = await owner.client.post(`${path}/${interview.id}/cancel`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Interview).status).toBe('CANCELLED');
    const again = await owner.client.post(`${path}/${interview.id}/cancel`);
    expect(again.status).toBe(409);
    // Una entrevista cerrada no admite reenvío de link.
    expect((await owner.client.post(`${path}/${interview.id}/resend`)).status).toBe(409);
    // Cancelada, el candidato puede recibir una nueva entrevista para la misma vacante.
    await createInterview(owner.client, orgId, job.id, candidate.id);
  });

  it('refuses to cancel a COMPLETED interview (terminal state)', async () => {
    const job = await createJob(owner.client, orgId);
    const candidate = await createCandidate(owner.client, orgId);
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`UPDATE "Interview" SET status = 'COMPLETED' WHERE id = $1`, [interview.id]),
    );
    expect((await owner.client.post(`${path}/${interview.id}/cancel`)).status).toBe(409);
  });

  it('resend rotates the link and emails the new one', async () => {
    const job = await createJob(owner.client, orgId);
    const candidate = await createCandidate(owner.client, orgId);
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    const oldToken = tokenFromLink(interview.devOnlyMagicLink);
    const res = await owner.client.post(`${path}/${interview.id}/resend`);
    expect(res.status).toBe(200);
    const resent = (await res.json()) as Interview;
    const newToken = tokenFromLink(resent.devOnlyMagicLink);
    expect(newToken).not.toBe(oldToken);
    expect(t.email.lastTo(candidate.email)?.text).toContain(newToken);
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ magicLinkHash: string }>(
        'SELECT "magicLinkHash" FROM "Interview" WHERE id = $1',
        [interview.id],
      );
      expect(rows[0]?.magicLinkHash).toBe(sha256(newToken));
      const audit = await pg.query(
        `SELECT 1 FROM "AuditLog" WHERE action = 'interview.link_resent' AND "targetId" = $1`,
        [interview.id],
      );
      expect(audit.rowCount).toBe(1);
    });
  });

  it('keeps the interview when the email fails (the recruiter can resend)', async () => {
    const job = await createJob(owner.client, orgId);
    const candidate = await createCandidate(owner.client, orgId);
    t.email.failNext = true;
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    expect(interview.status).toBe('INVITED');
    expect(t.email.lastTo(candidate.email)).toBeUndefined();
  });

  it('lists the org interviews with job title and candidate name', async () => {
    const { items } = (await (await owner.client.get(path)).json()) as { items: Interview[] };
    expect(items.length).toBeGreaterThan(3);
    expect(items.every((i) => i.jobTitle.length > 0 && i.candidateName.length > 0)).toBe(true);
    expect(items.every((i) => i.devOnlyMagicLink === undefined)).toBe(true);
  });

  it('GET by id returns the detail with candidate, job and round summaries', async () => {
    const job = await createJob(owner.client, orgId, { title: 'Detail Dev', level: 'SENIOR' });
    const candidate = await createCandidate(owner.client, orgId, { name: 'Dana Detail' });
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    const res = await owner.client.get(`${path}/${interview.id}`);
    expect(res.status).toBe(200);
    const detail = interviewDetailSchema.parse(await res.json());
    expect(detail).toMatchObject({
      id: interview.id,
      status: 'INVITED',
      jobTitle: 'Detail Dev',
      candidateName: 'Dana Detail',
      candidate: { id: candidate.id, name: 'Dana Detail', email: candidate.email },
      job: { id: job.id, title: 'Detail Dev', level: 'SENIOR', status: 'OPEN' },
      rounds: [],
    });
    expect(detail).not.toHaveProperty('devOnlyMagicLink');

    // Con una ronda creada, aparece su resumen.
    const roundId = randomUUID();
    await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(
        `INSERT INTO "Round" (id, "organizationId", "interviewId", type, status, "durationMs", "updatedAt")
         VALUES ($1, $2, $3, 'BEHAVIORAL', 'IN_PROGRESS', 42000, now())`,
        [roundId, orgId, interview.id],
      ),
    );
    const withRound = interviewDetailSchema.parse(
      await (await owner.client.get(`${path}/${interview.id}`)).json(),
    );
    expect(withRound.rounds).toEqual([
      expect.objectContaining({ type: 'BEHAVIORAL', status: 'IN_PROGRESS', durationMs: 42000 }),
    ]);
  });

  it('GET by id: 404 for an unknown or non-uuid id', async () => {
    expect((await owner.client.get(`${path}/${randomUUID()}`)).status).toBe(404);
    expect((await owner.client.get(`${path}/not-a-uuid`)).status).toBe(404);
  });

  it('GET by id is anti-BOLA: another org gets 404 (own path) or 403 (foreign path)', async () => {
    const job = await createJob(owner.client, orgId);
    const candidate = await createCandidate(owner.client, orgId);
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    const other = await registerOrg(t.baseUrl, 'Interviews Other Org');
    const otherOrg = other.session.organization.id;
    // Con su propia empresa en la ruta, la entrevista de A no existe.
    expect((await other.client.get(`/v1/orgs/${otherOrg}/interviews/${interview.id}`)).status).toBe(
      404,
    );
    // Con la empresa de A en la ruta, el guard de membresía corta antes.
    expect((await other.client.get(`${path}/${interview.id}`)).status).toBe(403);
    expect((await new HttpClient(t.baseUrl).get(`${path}/${interview.id}`)).status).toBe(401);
  });

  it('GET by id is readable by a RECRUITER, like the list', async () => {
    const job = await createJob(owner.client, orgId);
    const candidate = await createCandidate(owner.client, orgId);
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    const inv = await owner.client.post(`/v1/orgs/${orgId}/invitations`, {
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
    expect((await recruiter.get(path)).status).toBe(200);
    expect((await recruiter.get(`${path}/${interview.id}`)).status).toBe(200);
  });

  it('never returns the magic link in production', async () => {
    const prod = await createTestApp({ env: { NODE_ENV: 'production' } });
    try {
      const o = await registerOrg(prod.baseUrl, 'Prod Org');
      const id = o.session.organization.id;
      const job = await createJob(o.client, id);
      const candidate = await createCandidate(o.client, id);
      const interview = await createInterview(o.client, id, job.id, candidate.id);
      expect(interview.devOnlyMagicLink).toBeUndefined();
      expect(prod.email.lastTo(candidate.email)?.text).toMatch(/\/i\/[A-Za-z0-9_-]{43}/);
    } finally {
      await prod.close();
    }
  });
});
