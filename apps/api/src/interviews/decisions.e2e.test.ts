import { randomUUID } from 'node:crypto';
import type { Candidate, Interview } from '@hiremind/shared';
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
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

/**
 * Decisiones de contratación por entrevista (descartar, avanzar, contratar, deshacer) y archivo de
 * candidatos.
 * Lo crítico: aislamiento entre empresas (anti-BOLA), que descartar cancele el magic link y que un
 * candidato archivado no pueda recibir entrevistas nuevas.
 */
describe('hiring decisions and candidate archive (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let base: string;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Decisions Org');
    orgId = owner.session.organization.id;
    base = `/v1/orgs/${orgId}`;
  });

  afterAll(async () => {
    await t.close();
  });

  async function freshInterview(client: HttpClient = owner.client) {
    const job = await createJob(client, orgId, { language: 'es', title: 'Dev Backend' });
    const candidate = await createCandidate(client, orgId);
    const interview = await createInterview(client, orgId, job.id, candidate.id);
    return { job, candidate, interview };
  }

  const decide = (client: HttpClient, interviewId: string, body: unknown) =>
    client.post(`${base}/interviews/${interviewId}/decision`, body);

  const setStatus = (interviewId: string, status: string) =>
    withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`UPDATE "Interview" SET status = $2::"InterviewStatus" WHERE id = $1`, [
        interviewId,
        status,
      ]),
    );

  async function auditCount(action: string, targetId: string): Promise<number> {
    return withPg(TEST_DB.migrationUrl, async (pg) => {
      const res = await pg.query('SELECT 1 FROM "AuditLog" WHERE action = $1 AND "targetId" = $2', [
        action,
        targetId,
      ]);
      return res.rowCount ?? 0;
    });
  }

  async function newRecruiter(): Promise<HttpClient> {
    const inv = await owner.client.post(`${base}/invitations`, {
      email: `recruiter-${randomUUID()}@example.test`,
      role: 'RECRUITER',
    });
    const { devOnlyToken } = (await inv.json()) as { devOnlyToken: string };
    const recruiter = new HttpClient(t.baseUrl);
    const accepted = await recruiter.post('/v1/invitations/accept', {
      token: devOnlyToken,
      name: 'Recruiter',
      password: STRONG_PASSWORD,
    });
    expect(accepted.status).toBeLessThan(300);
    return recruiter;
  }

  describe('discard (REJECTED) and undo', () => {
    it('discarding an in-progress interview cancels it and kills the magic link', async () => {
      const { candidate, interview } = await freshInterview();
      const token = tokenFromLink(interview.devOnlyMagicLink);
      const sent = t.email.sent.length;

      const res = await decide(owner.client, interview.id, {
        decision: 'REJECTED',
        reason: '  Sin experiencia en NestJS  ',
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Interview;
      expect(body).toMatchObject({
        status: 'CANCELLED',
        decision: 'REJECTED',
        decisionReason: 'Sin experiencia en NestJS',
      });
      expect(body.decidedAt).not.toBeNull();

      // El magic link deja de funcionar.
      const session = await new HttpClient(t.baseUrl).post('/v1/candidate/sessions', { token });
      expect(session.status).toBe(401);
      // Sin "notificar", no sale ningún correo.
      expect(t.email.sent.length).toBe(sent);
      expect(t.email.lastTo(candidate.email)?.subject).not.toMatch(/actualización/i);

      expect(await auditCount('interview.cancelled', interview.id)).toBe(1);
      expect(await auditCount('interview.decision_set', interview.id)).toBe(1);
      // El motivo interno no va a la auditoría.
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const leak = await pg.query(
          `SELECT 1 FROM "AuditLog" WHERE "targetId" = $1 AND ("after"::text LIKE '%NestJS%' OR "before"::text LIKE '%NestJS%')`,
          [interview.id],
        );
        expect(leak.rowCount).toBe(0);
      });

      // Detalle y lista exponen la decisión.
      const detail = (await (
        await owner.client.get(`${base}/interviews/${interview.id}`)
      ).json()) as Interview;
      expect(detail.decision).toBe('REJECTED');
    });

    it('discarding a TECHNICAL (technical interview mode) interview in progress cancels it', async () => {
      const { interview } = await freshInterview();
      await withPg(TEST_DB.migrationUrl, (pg) =>
        pg.query(`UPDATE "Interview" SET status = 'TECHNICAL' WHERE id = $1`, [interview.id]),
      );
      const res = await decide(owner.client, interview.id, { decision: 'REJECTED' });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: 'CANCELLED', decision: 'REJECTED' });
      expect(await auditCount('interview.cancelled', interview.id)).toBe(1);
    });

    it('discarding a COMPLETED interview keeps its status', async () => {
      const { interview } = await freshInterview();
      await withPg(TEST_DB.migrationUrl, (pg) =>
        pg.query(`UPDATE "Interview" SET status = 'COMPLETED' WHERE id = $1`, [interview.id]),
      );
      const res = await decide(owner.client, interview.id, { decision: 'REJECTED' });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        status: 'COMPLETED',
        decision: 'REJECTED',
        decisionReason: null,
      });
      expect(await auditCount('interview.cancelled', interview.id)).toBe(0);
    });

    it('undo returns to PENDING and clears the reason; the interview stays closed', async () => {
      const { interview } = await freshInterview();
      expect(
        (await decide(owner.client, interview.id, { decision: 'REJECTED', reason: 'nota' })).status,
      ).toBe(200);
      // La misma decisión dos veces es un conflicto.
      expect((await decide(owner.client, interview.id, { decision: 'REJECTED' })).status).toBe(409);

      const res = await decide(owner.client, interview.id, { decision: 'PENDING' });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        decision: 'PENDING',
        decisionReason: null,
        decidedAt: null,
        status: 'CANCELLED',
      });
      expect(await auditCount('interview.decision_undone', interview.id)).toBe(1);
      expect((await decide(owner.client, interview.id, { decision: 'PENDING' })).status).toBe(409);
    });

    it('notifies the candidate only when asked, in the job language and without the reason', async () => {
      const { candidate, interview } = await freshInterview();
      const res = await decide(owner.client, interview.id, {
        decision: 'REJECTED',
        reason: 'motivo-interno-secreto',
        notifyCandidate: true,
      });
      expect(res.status).toBe(200);
      const mail = t.email.lastTo(candidate.email);
      expect(mail?.subject).toBe(
        'Actualización sobre tu proceso para Dev Backend en Decisions Org',
      );
      expect(mail?.text).not.toContain('motivo-interno-secreto');
      expect(mail?.html).not.toContain('motivo-interno-secreto');
      // Sin links: el proceso terminó.
      expect(mail?.html).not.toMatch(/<a\s/i);
      expect(mail?.text).not.toMatch(/https?:\/\//);
    });

    it('advancing does not cancel the interview and keeps its status', async () => {
      const { interview } = await freshInterview();
      await setStatus(interview.id, 'BEHAVIORAL');
      const advanced = await decide(owner.client, interview.id, { decision: 'ADVANCED' });
      expect(advanced.status).toBe(200);
      expect(await advanced.json()).toMatchObject({ decision: 'ADVANCED', status: 'BEHAVIORAL' });
      expect(await auditCount('interview.cancelled', interview.id)).toBe(0);
    });

    it('validates the body as a whitelist', async () => {
      const { interview } = await freshInterview();
      const bad = [
        {},
        { decision: 'MAYBE' },
        { decision: 'REJECTED', reason: 'x'.repeat(501) },
        { decision: 'REJECTED', reason: 'bad\u0000char' },
        { decision: 'PENDING', reason: 'no' },
        { decision: 'ADVANCED', notifyCandidate: true },
        { decision: 'REJECTED', extra: true },
        { decision: 'REJECTED', expectedDecision: 'MAYBE' },
      ];
      for (const body of bad) {
        expect((await decide(owner.client, interview.id, body)).status, JSON.stringify(body)).toBe(
          400,
        );
      }
      expect((await decide(owner.client, 'not-a-uuid', { decision: 'REJECTED' })).status).toBe(404);
      expect(
        (
          await decide(owner.client, '00000000-0000-7000-8000-0000000000aa', {
            decision: 'REJECTED',
          })
        ).status,
      ).toBe(404);
    });
  });

  describe('advance and hire rules', () => {
    it('hire is allowed only once the evaluation is completed (409 decision_not_allowed)', async () => {
      const { interview } = await freshInterview();
      for (const status of ['INVITED', 'BEHAVIORAL', 'TECHNICAL', 'EVALUATING', 'CANCELLED']) {
        await setStatus(interview.id, status);
        const res = await decide(owner.client, interview.id, { decision: 'HIRED' });
        expect(res.status, status).toBe(409);
        expect(await res.json()).toMatchObject({ error: 'decision_not_allowed' });
      }
      expect(await auditCount('interview.decision_set', interview.id)).toBe(0);

      await setStatus(interview.id, 'COMPLETED');
      const hired = await decide(owner.client, interview.id, {
        decision: 'HIRED',
        reason: '  Excelente defensa técnica  ',
      });
      expect(hired.status).toBe(200);
      const body = (await hired.json()) as Interview;
      expect(body).toMatchObject({
        status: 'COMPLETED',
        decision: 'HIRED',
        decisionReason: 'Excelente defensa técnica',
      });
      expect(body.decidedAt).not.toBeNull();
      expect(await auditCount('interview.decision_set', interview.id)).toBe(1);
      // El motivo no va a la auditoría.
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const leak = await pg.query(
          `SELECT 1 FROM "AuditLog" WHERE "targetId" = $1 AND "after"::text LIKE '%defensa%'`,
          [interview.id],
        );
        expect(leak.rowCount).toBe(0);
      });
    });

    it('advance needs a started, live process (not invited, consented, cancelled or expired)', async () => {
      const { interview } = await freshInterview();
      for (const status of ['INVITED', 'CONSENTED', 'CANCELLED', 'EXPIRED']) {
        await setStatus(interview.id, status);
        const res = await decide(owner.client, interview.id, { decision: 'ADVANCED' });
        expect(res.status, status).toBe(409);
        expect(await res.json()).toMatchObject({ error: 'decision_not_allowed' });
      }
      await setStatus(interview.id, 'EVALUATING');
      const advanced = await decide(owner.client, interview.id, {
        decision: 'ADVANCED',
        reason: 'Pasa a entrevista con el equipo',
      });
      expect(advanced.status).toBe(200);
      expect(await advanced.json()).toMatchObject({
        decision: 'ADVANCED',
        status: 'EVALUATING',
        decisionReason: 'Pasa a entrevista con el equipo',
      });
    });

    it('advance -> hire -> undo back to PENDING clears reason and date', async () => {
      const { interview } = await freshInterview();
      await setStatus(interview.id, 'COMPLETED');
      expect((await decide(owner.client, interview.id, { decision: 'ADVANCED' })).status).toBe(200);
      expect((await decide(owner.client, interview.id, { decision: 'ADVANCED' })).status).toBe(409);
      expect(
        (await decide(owner.client, interview.id, { decision: 'HIRED', reason: 'ok' })).status,
      ).toBe(200);
      const undone = await decide(owner.client, interview.id, { decision: 'PENDING' });
      expect(undone.status).toBe(200);
      expect(await undone.json()).toMatchObject({
        decision: 'PENDING',
        decisionReason: null,
        decidedAt: null,
        status: 'COMPLETED',
      });
      expect(await auditCount('interview.decision_undone', interview.id)).toBe(1);
    });

    it('a hired or discarded interview only allows undo (409, no email, nothing changes)', async () => {
      const { candidate, interview } = await freshInterview();
      await setStatus(interview.id, 'COMPLETED');
      expect((await decide(owner.client, interview.id, { decision: 'HIRED' })).status).toBe(200);
      const sent = t.email.sent.length;
      for (const body of [
        { decision: 'REJECTED', notifyCandidate: true },
        { decision: 'ADVANCED' },
      ]) {
        const res = await decide(owner.client, interview.id, body);
        expect(res.status, JSON.stringify(body)).toBe(409);
        expect(await res.json()).toMatchObject({ error: 'decision_not_allowed' });
      }
      expect(t.email.sent.length).toBe(sent);
      expect(t.email.lastTo(candidate.email)?.subject ?? '').not.toMatch(/Actualización/);

      expect((await decide(owner.client, interview.id, { decision: 'PENDING' })).status).toBe(200);
      expect((await decide(owner.client, interview.id, { decision: 'REJECTED' })).status).toBe(200);
      for (const decision of ['HIRED', 'ADVANCED']) {
        const res = await decide(owner.client, interview.id, { decision });
        expect(res.status, decision).toBe(409);
        expect(await res.json()).toMatchObject({ error: 'decision_not_allowed' });
      }
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const i = await pg.query<{ decision: string }>(
          'SELECT decision FROM "Interview" WHERE id = $1',
          [interview.id],
        );
        expect(i.rows[0]).toEqual({ decision: 'REJECTED' });
      });
    });

    it('a stale client (expectedDecision differs) gets 409 and changes nothing', async () => {
      const { candidate, interview } = await freshInterview();
      await setStatus(interview.id, 'COMPLETED');
      // Otro reclutador contrató mientras esta pestaña aún veía "sin decisión".
      expect(
        (
          await decide(owner.client, interview.id, {
            decision: 'HIRED',
            expectedDecision: 'PENDING',
          })
        ).status,
      ).toBe(200);
      const sent = t.email.sent.length;
      const stale = await decide(owner.client, interview.id, {
        decision: 'REJECTED',
        notifyCandidate: true,
        expectedDecision: 'PENDING',
      });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ error: 'conflict' });
      expect(t.email.sent.length).toBe(sent);
      expect(t.email.lastTo(candidate.email)?.subject ?? '').not.toMatch(/Actualización/);
      // Con la decisión vigente sí se puede deshacer.
      expect(
        (
          await decide(owner.client, interview.id, {
            decision: 'PENDING',
            expectedDecision: 'HIRED',
          })
        ).status,
      ).toBe(200);
    });

    it('advancing or hiring never emails the candidate', async () => {
      const { interview } = await freshInterview();
      await setStatus(interview.id, 'COMPLETED');
      const sent = t.email.sent.length;
      expect((await decide(owner.client, interview.id, { decision: 'ADVANCED' })).status).toBe(200);
      expect((await decide(owner.client, interview.id, { decision: 'HIRED' })).status).toBe(200);
      expect(t.email.sent.length).toBe(sent);
      // Avisar al candidato solo existe con el descarte.
      expect(
        (await decide(owner.client, interview.id, { decision: 'PENDING', notifyCandidate: true }))
          .status,
      ).toBe(400);
    });
  });

  describe('archive and restore', () => {
    const list = async (client: HttpClient, query = '') => {
      const res = await client.get(`${base}/candidates${query}`);
      expect(res.status).toBe(200);
      return ((await res.json()) as { items: Candidate[] }).items.map((c) => c.id);
    };

    it('hides archived candidates by default, blocks new interviews (409) and restores', async () => {
      const job = await createJob(owner.client, orgId);
      const candidate = await createCandidate(owner.client, orgId);

      const archived = await owner.client.post(`${base}/candidates/${candidate.id}/archive`);
      expect(archived.status).toBe(200);
      expect(((await archived.json()) as Candidate).archivedAt).not.toBeNull();
      expect((await owner.client.post(`${base}/candidates/${candidate.id}/archive`)).status).toBe(
        409,
      );

      expect(await list(owner.client)).not.toContain(candidate.id);
      expect(await list(owner.client, '?includeArchived=true')).toContain(candidate.id);
      // El detalle sigue disponible (archivar no borra datos).
      expect((await owner.client.get(`${base}/candidates/${candidate.id}`)).status).toBe(200);

      const invite = await owner.client.post(`${base}/interviews`, {
        jobId: job.id,
        candidateId: candidate.id,
      });
      expect(invite.status).toBe(409);
      expect(await invite.json()).toMatchObject({ error: 'candidate_archived' });

      const restored = await owner.client.post(`${base}/candidates/${candidate.id}/restore`);
      expect(restored.status).toBe(200);
      expect(((await restored.json()) as Candidate).archivedAt).toBeNull();
      expect((await owner.client.post(`${base}/candidates/${candidate.id}/restore`)).status).toBe(
        409,
      );
      expect(await list(owner.client)).toContain(candidate.id);
      await createInterview(owner.client, orgId, job.id, candidate.id);

      expect(await auditCount('candidate.archived', candidate.id)).toBe(1);
      expect(await auditCount('candidate.restored', candidate.id)).toBe(1);
    });

    it('validates the list query as a whitelist', async () => {
      expect((await owner.client.get(`${base}/candidates?includeArchived=yes`)).status).toBe(400);
      expect((await owner.client.get(`${base}/candidates?other=1`)).status).toBe(400);
      expect((await owner.client.get(`${base}/candidates?includeArchived=false`)).status).toBe(200);
    });
  });

  describe('authorization', () => {
    it('anti-BOLA: another org cannot decide, archive or restore (403 foreign path, 404 own path)', async () => {
      const { candidate, interview } = await freshInterview();
      const other = await registerOrg(t.baseUrl, 'Decisions Intruder Org');
      const otherBase = `/v1/orgs/${other.session.organization.id}`;

      // Ruta con la empresa de A: el guard de membresía corta.
      expect((await decide(other.client, interview.id, { decision: 'REJECTED' })).status).toBe(403);
      expect((await other.client.post(`${base}/candidates/${candidate.id}/archive`)).status).toBe(
        403,
      );
      expect((await other.client.post(`${base}/candidates/${candidate.id}/restore`)).status).toBe(
        403,
      );
      // Ruta con su propia empresa: el recurso de A no existe.
      expect(
        (
          await other.client.post(`${otherBase}/interviews/${interview.id}/decision`, {
            decision: 'REJECTED',
          })
        ).status,
      ).toBe(404);
      expect(
        (await other.client.post(`${otherBase}/candidates/${candidate.id}/archive`)).status,
      ).toBe(404);
      expect(
        (await other.client.post(`${otherBase}/candidates/${candidate.id}/restore`)).status,
      ).toBe(404);
      // Sin sesión: 401.
      const anon = new HttpClient(t.baseUrl);
      expect((await decide(anon, interview.id, { decision: 'REJECTED' })).status).toBe(401);
      expect((await anon.post(`${base}/candidates/${candidate.id}/archive`)).status).toBe(401);

      // Nada cambió en A.
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const i = await pg.query<{ status: string; decision: string }>(
          'SELECT status, decision FROM "Interview" WHERE id = $1',
          [interview.id],
        );
        expect(i.rows[0]).toEqual({ status: 'INVITED', decision: 'PENDING' });
        const c = await pg.query<{ archivedAt: Date | null }>(
          'SELECT "archivedAt" FROM "Candidate" WHERE id = $1',
          [candidate.id],
        );
        expect(c.rows[0]?.archivedAt).toBeNull();
      });
      // Tampoco ve los candidatos archivados de A con includeArchived.
      const otherList = await other.client.get(`${otherBase}/candidates?includeArchived=true`);
      const ids = ((await otherList.json()) as { items: Candidate[] }).items.map((c) => c.id);
      expect(ids).not.toContain(candidate.id);
    });

    it('anti-BOLA: another org cannot advance or hire (403 foreign path, 404 own path)', async () => {
      const { interview } = await freshInterview();
      await withPg(TEST_DB.migrationUrl, (pg) =>
        pg.query(`UPDATE "Interview" SET status = 'COMPLETED' WHERE id = $1`, [interview.id]),
      );
      const other = await registerOrg(t.baseUrl, 'Decisions Intruder Org 2');
      const otherBase = `/v1/orgs/${other.session.organization.id}`;
      for (const decision of ['ADVANCED', 'HIRED']) {
        expect((await decide(other.client, interview.id, { decision })).status).toBe(403);
        expect(
          (
            await other.client.post(`${otherBase}/interviews/${interview.id}/decision`, {
              decision,
            })
          ).status,
        ).toBe(404);
      }
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const i = await pg.query<{ decision: string; decidedById: string | null }>(
          'SELECT decision, "decidedById" FROM "Interview" WHERE id = $1',
          [interview.id],
        );
        expect(i.rows[0]).toEqual({ decision: 'PENDING', decidedById: null });
      });
    });

    it('a RECRUITER can advance and hire (like the OWNER)', async () => {
      const recruiter = await newRecruiter();
      const { interview } = await freshInterview();
      await withPg(TEST_DB.migrationUrl, (pg) =>
        pg.query(`UPDATE "Interview" SET status = 'COMPLETED' WHERE id = $1`, [interview.id]),
      );
      expect((await decide(recruiter, interview.id, { decision: 'ADVANCED' })).status).toBe(200);
      expect((await decide(recruiter, interview.id, { decision: 'HIRED' })).status).toBe(200);
      expect((await decide(recruiter, interview.id, { decision: 'PENDING' })).status).toBe(200);
    });

    it('a RECRUITER can discard, undo, archive and restore (like the OWNER)', async () => {
      const recruiter = await newRecruiter();
      const { candidate, interview } = await freshInterview();
      expect((await decide(recruiter, interview.id, { decision: 'REJECTED' })).status).toBe(200);
      expect((await decide(recruiter, interview.id, { decision: 'PENDING' })).status).toBe(200);
      expect((await recruiter.post(`${base}/candidates/${candidate.id}/archive`)).status).toBe(200);
      expect((await recruiter.post(`${base}/candidates/${candidate.id}/restore`)).status).toBe(200);
    });
  });
});
