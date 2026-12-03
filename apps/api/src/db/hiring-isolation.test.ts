import { randomUUID } from 'node:crypto';
import type { SessionResponse } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../auth/token.service.js';
import { SAMPLE_DRAFT, SAMPLE_PROFILE } from '../test/fake-ai.js';
import {
  candidateEmail,
  createCandidate,
  createInterview,
  createJob,
  cvForm,
  GLOBAL_PERSONAS,
  jobInput,
} from '../test/hiring-fixtures.js';
import { createTestApp, type HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { tenantStorage } from './tenant-context.js';
import { TenantViolationError } from './tenant-extension.js';

/** Criterio de F2: la empresa A nunca lee ni escribe vacantes, candidatos, entrevistas, CV ni AiCall de B. */
describe('hiring tenant isolation', () => {
  let t: TestApp;
  let a: { client: HttpClient; session: SessionResponse };
  let b: { client: HttpClient; session: SessionResponse };
  let orgA: string;
  let orgB: string;
  const bIds = { job: '', candidate: '', interview: '', persona: '' };

  const asOrg = <T>(session: SessionResponse, fn: () => Promise<T>) =>
    tenantStorage.run({ orgId: session.organization.id, userId: session.user.id }, fn);

  beforeAll(async () => {
    t = await createTestApp();
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
    t.ai.respond('job_draft', () => SAMPLE_DRAFT);
    a = await registerOrg(t.baseUrl, 'Hiring A');
    b = await registerOrg(t.baseUrl, 'Hiring B');
    orgA = a.session.organization.id;
    orgB = b.session.organization.id;

    const job = await createJob(b.client, orgB);
    const candidate = await createCandidate(b.client, orgB);
    const interview = await createInterview(b.client, orgB, job.id, candidate.id);
    await t.queue.drain();
    // B genera llamadas de IA (perfil del CV + borrador de vacante).
    await b.client.post(`/v1/orgs/${orgB}/jobs/draft`, {
      brief: 'Backend role in Go',
      language: 'en',
    });
    bIds.job = job.id;
    bIds.candidate = candidate.id;
    bIds.interview = interview.id;
    // B tiene una persona propia (vía dueño de la base: la API de F2 aún no crea personas).
    bIds.persona = randomUUID();
    await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(
        `INSERT INTO "Persona" (id, "organizationId", name, role, language, voice, personality, "updatedAt")
         VALUES ($1, $2, 'B persona', 'DEFENSE', 'es', 'Puck', 'private', now())`,
        [bIds.persona, orgB],
      ),
    );
  });

  afterAll(async () => {
    await t.close();
  });

  describe('through the Prisma extension', () => {
    it('reads only org A rows, even when asking for B explicitly', async () => {
      const result = await asOrg(a.session, () =>
        t.db.tenant(async (tx) => ({
          job: await tx.job.findUnique({ where: { id: bIds.job } }),
          jobs: await tx.job.findMany({ where: { organizationId: orgB } }),
          candidate: await tx.candidate.findUnique({ where: { id: bIds.candidate } }),
          interview: await tx.interview.findUnique({ where: { id: bIds.interview } }),
          interviewsOr: await tx.interview.findMany({
            where: { OR: [{ organizationId: orgB }, { status: 'INVITED' }] },
          }),
          aiCalls: await tx.aiCall.findMany({ where: { organizationId: orgB } }),
          personas: await tx.persona.findMany(),
        })),
      );
      expect(result.job).toBeNull();
      expect(result.jobs).toEqual([]);
      expect(result.candidate).toBeNull();
      expect(result.interview).toBeNull();
      expect(result.interviewsOr.every((i) => i.organizationId === orgA)).toBe(true);
      expect(result.aiCalls).toEqual([]);
      // Ve las 4 globales y ninguna persona de B.
      expect(result.personas.map((p) => p.id)).not.toContain(bIds.persona);
      expect(result.personas.filter((p) => p.organizationId === null)).toHaveLength(4);
    });

    it('rejects writes into B and cannot modify B or global rows', async () => {
      await expect(
        asOrg(a.session, () =>
          t.db.tenant((tx) =>
            tx.candidate.create({
              data: { organizationId: orgB, name: 'x', email: candidateEmail() },
            }),
          ),
        ),
      ).rejects.toBeInstanceOf(TenantViolationError);
      const updated = await asOrg(a.session, () =>
        t.db.tenant(async (tx) => ({
          jobs: await tx.job.updateMany({ where: { id: bIds.job }, data: { title: 'pwned' } }),
          interviews: await tx.interview.updateMany({
            where: { id: bIds.interview },
            data: { status: 'CANCELLED' },
          }),
          globals: await tx.persona.updateMany({
            where: { id: GLOBAL_PERSONAS.behavioralEs },
            data: { name: 'pwned' },
          }),
          deleted: await tx.candidate.deleteMany({ where: { id: bIds.candidate } }),
        })),
      );
      expect(updated).toEqual({
        jobs: { count: 0 },
        interviews: { count: 0 },
        globals: { count: 0 },
        deleted: { count: 0 },
      });
    });

    it('the database refuses an interview pointing at another org job or candidate', async () => {
      // Aunque la app tuviera un bug, la FK compuesta (organizationId, jobId) lo impide.
      const own = await createCandidate(a.client, orgA);
      await expect(
        asOrg(a.session, () =>
          t.db.tenant((tx) =>
            tx.interview.create({
              data: {
                organizationId: orgA,
                jobId: bIds.job,
                candidateId: own.id,
                magicLinkHash: hashToken(randomUUID()),
                linkExpiresAt: new Date(Date.now() + 60_000),
              },
            }),
          ),
        ),
      ).rejects.toThrow();
    });
  });

  describe('through RLS (direct SQL as the app role)', () => {
    it('without an org only the global personas are visible', async () => {
      await withPg(TEST_DB.appUrl, async (pg) => {
        for (const table of ['Job', 'Candidate', 'Interview', 'AiCall']) {
          const { rows } = await pg.query<{ n: string }>(`SELECT count(*) AS n FROM "${table}"`);
          expect({ table, n: rows[0]?.n }).toEqual({ table, n: '0' });
        }
        const { rows } = await pg.query<{ organizationId: string | null }>(
          'SELECT "organizationId" FROM "Persona"',
        );
        expect(rows).toHaveLength(4);
        expect(rows.every((r) => r.organizationId === null)).toBe(true);
      });
    });

    it('with org A set, nothing from B is visible or writable', async () => {
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
        for (const table of ['Job', 'Candidate', 'Interview', 'AiCall', 'Persona']) {
          const { rowCount } = await pg.query(
            `SELECT 1 FROM "${table}" WHERE "organizationId" = $1`,
            [orgB],
          );
          expect({ table, rowCount }).toEqual({ table, rowCount: 0 });
        }
        const updated = await pg.query(`UPDATE "Job" SET title = 'pwned' WHERE id = $1`, [
          bIds.job,
        ]);
        expect(updated.rowCount).toBe(0);
        await expect(
          pg.query(
            `INSERT INTO "Candidate" (id, "organizationId", name, email, "updatedAt")
             VALUES (gen_random_uuid(), $1, 'x', 'x@example.test', now())`,
            [orgB],
          ),
        ).rejects.toThrow(/row-level security/);
        await pg.query('ROLLBACK');
      });
    });

    it('global personas are read-only for the app role', async () => {
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
        const updated = await pg.query(`UPDATE "Persona" SET name = 'pwned'`);
        // Solo podría tocar personas propias de A (no tiene): ninguna global.
        expect(updated.rowCount).toBe(0);
        const deleted = await pg.query(`DELETE FROM "Persona" WHERE "organizationId" IS NULL`);
        expect(deleted.rowCount).toBe(0);
        await expect(
          pg.query(
            `INSERT INTO "Persona" (id, "organizationId", name, role, language, voice, personality, "updatedAt")
             VALUES (gen_random_uuid(), NULL, 'fake global', 'DEFENSE', 'es', 'x', 'x', now())`,
          ),
        ).rejects.toThrow(/row-level security/);
        await pg.query('ROLLBACK');
      });
    });

    it('AiCall is append-only and the budget flag only exposes the aggregate path', async () => {
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query("SELECT set_config('app.current_org', $1, true)", [orgB]);
        await expect(pg.query('DELETE FROM "AiCall"')).rejects.toThrow(/permission denied/);
        await pg.query('ROLLBACK');
        await pg.query('BEGIN');
        await pg.query("SELECT set_config('app.current_org', $1, true)", [orgB]);
        await expect(pg.query(`UPDATE "AiCall" SET "costUsd" = 0`)).rejects.toThrow(
          /permission denied/,
        );
        await pg.query('ROLLBACK');
      });
      // El gasto global suma todas las empresas sin exponer filas.
      const total = await t.db.aiCostSince(new Date(Date.now() - 60 * 60 * 1000));
      expect(total).toBeGreaterThan(0);
    });

    it('a magic link hash only reveals its own interview', async () => {
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query("SELECT set_config('app.lookup_hash', $1, true)", [hashToken('nope')]);
        const { rowCount } = await pg.query('SELECT 1 FROM "Interview"');
        expect(rowCount).toBe(0);
        await pg.query('ROLLBACK');
      });
    });
  });

  describe('through the API (anti-BOLA)', () => {
    it('A gets 403 on every B route (:orgId of another org)', async () => {
      const routes: [string, string, unknown?][] = [
        ['GET', `/v1/orgs/${orgB}/personas`],
        ['GET', `/v1/orgs/${orgB}/jobs`],
        ['POST', `/v1/orgs/${orgB}/jobs`, jobInput()],
        ['POST', `/v1/orgs/${orgB}/jobs/draft`, { brief: 'Backend role in Go', language: 'en' }],
        ['GET', `/v1/orgs/${orgB}/jobs/${bIds.job}`],
        ['PATCH', `/v1/orgs/${orgB}/jobs/${bIds.job}`, { title: 'pwned' }],
        ['GET', `/v1/orgs/${orgB}/candidates`],
        ['GET', `/v1/orgs/${orgB}/candidates/${bIds.candidate}`],
        ['GET', `/v1/orgs/${orgB}/candidates/${bIds.candidate}/cv`],
        ['GET', `/v1/orgs/${orgB}/interviews`],
        ['POST', `/v1/orgs/${orgB}/interviews`, { jobId: bIds.job, candidateId: bIds.candidate }],
        ['POST', `/v1/orgs/${orgB}/interviews/${bIds.interview}/cancel`],
        ['POST', `/v1/orgs/${orgB}/interviews/${bIds.interview}/resend`],
      ];
      for (const [method, path, body] of routes) {
        const res = await a.client.request(method, path, body);
        expect({ method, path, status: res.status }).toEqual({ method, path, status: 403 });
      }
      const upload = await a.client.upload(
        `/v1/orgs/${orgB}/candidates`,
        cvForm({ name: 'Intruder', email: candidateEmail() }),
      );
      expect(upload.status).toBe(403);
    });

    it('A gets 404 for B ids under its own org', async () => {
      const routes: [string, string, unknown?][] = [
        ['GET', `/v1/orgs/${orgA}/jobs/${bIds.job}`],
        ['PATCH', `/v1/orgs/${orgA}/jobs/${bIds.job}`, { title: 'pwned' }],
        ['GET', `/v1/orgs/${orgA}/candidates/${bIds.candidate}`],
        ['GET', `/v1/orgs/${orgA}/candidates/${bIds.candidate}/cv`],
        ['POST', `/v1/orgs/${orgA}/interviews/${bIds.interview}/cancel`],
        ['POST', `/v1/orgs/${orgA}/interviews/${bIds.interview}/resend`],
      ];
      for (const [method, path, body] of routes) {
        const res = await a.client.request(method, path, body);
        expect({ method, path, status: res.status }).toEqual({ method, path, status: 404 });
      }
      // Una entrevista de A con la vacante o el candidato de B: no existen para A.
      const ownJob = await createJob(a.client, orgA);
      const ownCandidate = await createCandidate(a.client, orgA);
      const crossJob = await a.client.post(`/v1/orgs/${orgA}/interviews`, {
        jobId: bIds.job,
        candidateId: ownCandidate.id,
      });
      expect(crossJob.status).toBe(404);
      const crossCandidate = await a.client.post(`/v1/orgs/${orgA}/interviews`, {
        jobId: ownJob.id,
        candidateId: bIds.candidate,
      });
      expect(crossCandidate.status).toBe(404);
      // Una vacante de A no puede usar la persona privada de B.
      const crossPersona = await a.client.post(
        `/v1/orgs/${orgA}/jobs`,
        jobInput({ defensePersonaId: bIds.persona }),
      );
      expect(crossPersona.status).toBe(400);
    });

    it('B data is untouched after all of the above', async () => {
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const job = await pg.query<{ title: string }>('SELECT title FROM "Job" WHERE id = $1', [
          bIds.job,
        ]);
        expect(job.rows[0]?.title).toBe('Backend Engineer');
        const interview = await pg.query<{ status: string }>(
          'SELECT status FROM "Interview" WHERE id = $1',
          [bIds.interview],
        );
        expect(interview.rows[0]?.status).toBe('INVITED');
        const persona = await pg.query<{ name: string }>(
          'SELECT name FROM "Persona" WHERE id = $1',
          [GLOBAL_PERSONAS.behavioralEs],
        );
        expect(persona.rows[0]?.name).toBe('Lucía');
      });
      const personas = (await (await a.client.get(`/v1/orgs/${orgA}/personas`)).json()) as {
        items: { id: string }[];
      };
      expect(personas.items.map((p) => p.id)).not.toContain(bIds.persona);
    });
  });
});
