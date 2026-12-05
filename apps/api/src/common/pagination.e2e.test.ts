import {
  candidateListSchema,
  candidateSummarySchema,
  encodePageCursor,
  interviewListSchema,
  interviewSummarySchema,
  jobListSchema,
  jobSummarySchema,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  type Candidate,
  type Interview,
  type Job,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createCandidate, createInterview, createJob } from '../test/hiring-fixtures.js';
import { createTestApp, type HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

/*
 * Paginación por cursor de las listas de empresa (candidatos, entrevistas, vacantes): orden
 * estable, sin duplicados ni huecos aun con fechas iguales, filtros que se combinan con el cursor,
 * aislamiento entre empresas (un cursor ajeno no abre filas de otra) y 400 ante entradas inválidas.
 */

type Org = Awaited<ReturnType<typeof registerOrg>>;

async function getPage<S extends z.ZodType>(
  client: HttpClient,
  path: string,
  schema: S,
): Promise<z.infer<S>> {
  const res = await client.get(path);
  expect(res.status, path).toBe(200);
  return schema.parse(await res.json());
}

/** Recorre todas las páginas con `limit` y devuelve los ids en orden. */
async function walk(
  client: HttpClient,
  base: string,
  limit: number,
  schema: typeof candidateListSchema | typeof interviewListSchema | typeof jobListSchema,
): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  const sep = base.includes('?') ? '&' : '?';
  do {
    const query: string =
      `${sep}limit=${String(limit)}` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
    const page: { items: { id: string }[]; nextCursor: string | null } = await getPage(
      client,
      base + query,
      schema,
    );
    expect(page.items.length).toBeLessThanOrEqual(limit);
    ids.push(...page.items.map((i) => i.id));
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < 50);
  return { ids, pages };
}

async function errorOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

describe('cursor pagination of org lists (e2e)', () => {
  let t: TestApp;
  let owner: Org;
  let other: Org;
  let orgId: string;
  let otherOrgId: string;
  let jobs: Job[];
  let candidates: Candidate[];
  let interviews: Interview[];

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOrg(t.baseUrl, 'Paging Org');
    other = await registerOrg(t.baseUrl, 'Other Paging Org');
    orgId = owner.session.organization.id;
    otherOrgId = other.session.organization.id;

    jobs = [];
    for (let i = 0; i < 3; i++) {
      jobs.push(
        await createJob(owner.client, orgId, {
          title: `Paging role ${String(i)}`,
          status: i === 0 ? 'DRAFT' : 'OPEN',
        }),
      );
    }
    candidates = [];
    for (let i = 0; i < 5; i++) {
      candidates.push(
        await createCandidate(owner.client, orgId, {
          name: i === 4 ? 'Zoe Buscable' : `Paging Person ${String(i)}`,
          email: `paging-${String(i)}-${String(Date.now())}@example.test`,
        }),
      );
    }
    // Entrevistas: candidatos 0..3 en el rol 1, candidato 0 también en el rol 2.
    interviews = [];
    for (const c of candidates.slice(0, 4)) {
      interviews.push(await createInterview(owner.client, orgId, jobs[1]?.id ?? '', c.id));
    }
    interviews.push(
      await createInterview(owner.client, orgId, jobs[2]?.id ?? '', candidates[0]?.id ?? ''),
    );
    // La otra empresa tiene sus propias filas (no deben aparecer nunca).
    const foreignJob = await createJob(other.client, otherOrgId, { status: 'OPEN' });
    const foreign = await createCandidate(other.client, otherOrgId);
    await createInterview(other.client, otherOrgId, foreignJob.id, foreign.id);
    await t.queue.drain();
  });

  afterAll(async () => {
    await t.close();
  });

  describe('candidates', () => {
    const path = () => `/v1/orgs/${orgId}/candidates`;

    it('pages newest first without duplicates or gaps, ending with nextCursor null', async () => {
      const { ids, pages } = await walk(owner.client, path(), 2, candidateListSchema);
      expect(ids).toEqual(candidates.map((c) => c.id).reverse());
      expect(pages).toBe(3);
    });

    it('keeps a stable order on equal timestamps (tie-break by id)', async () => {
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        await pg.query(
          `UPDATE "Candidate" SET "createdAt" = '2026-01-01T00:00:00.000Z' WHERE "organizationId" = $1`,
          [orgId],
        );
      });
      const { ids } = await walk(owner.client, path(), 2, candidateListSchema);
      expect(ids).toHaveLength(candidates.length);
      expect(new Set(ids).size).toBe(candidates.length);
      expect(ids).toEqual([...ids].sort().reverse());
      // Vuelve a las fechas originales (las de creación) para el resto de las pruebas.
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        for (const c of candidates) {
          await pg.query(`UPDATE "Candidate" SET "createdAt" = $2 WHERE id = $1`, [
            c.id,
            c.createdAt,
          ]);
        }
      });
    });

    it('uses the default limit and returns the latest decision per candidate', async () => {
      const decided = interviews[4];
      expect(decided).toBeDefined();
      const res = await owner.client.post(
        `/v1/orgs/${orgId}/interviews/${decided?.id ?? ''}/decision`,
        { decision: 'REJECTED' },
      );
      expect(res.status).toBe(200);
      const page = await getPage(owner.client, path(), candidateListSchema);
      expect(page.items.length).toBeLessThanOrEqual(PAGE_LIMIT_DEFAULT);
      expect(page.nextCursor).toBeNull();
      const byId = new Map(page.items.map((c) => [c.id, c.latestDecision]));
      // Candidato 0: su entrevista más nueva (rol 2) es la descartada.
      expect(byId.get(candidates[0]?.id ?? '')).toBe('REJECTED');
      expect(byId.get(candidates[1]?.id ?? '')).toBe('PENDING');
      expect(byId.get(candidates[4]?.id ?? '')).toBeNull();
    });

    /** Búsqueda por POST (el texto va en el cuerpo, nunca en la URL). */
    async function search(client: HttpClient, body: Record<string, unknown>) {
      const res = await client.post(`${path()}/search`, body);
      expect(res.status, JSON.stringify(body)).toBe(200);
      return candidateListSchema.parse(await res.json());
    }

    it('searches by name or email and composes the search with the cursor', async () => {
      const byName = await search(owner.client, { q: 'zoe' });
      expect(byName.items.map((c) => c.id)).toEqual([candidates[4]?.id]);
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await search(owner.client, {
          q: 'paging-',
          limit: 2,
          ...(cursor === null ? {} : { cursor }),
        });
        expect(page.items.length).toBeLessThanOrEqual(2);
        ids.push(...page.items.map((c) => c.id));
        cursor = page.nextCursor;
      } while (cursor !== null && ids.length < 50);
      expect(ids).toEqual(candidates.map((c) => c.id).reverse());
      // Comodines de LIKE sin efecto especial más allá de la búsqueda (consulta parametrizada).
      const none = await search(owner.client, { q: '%%nadie' });
      expect(none.items).toEqual([]);
    });

    it('keeps the search out of the query string and isolates it per org', async () => {
      // `q` en la URL ya no se acepta (quedaría en los registros de peticiones).
      const inQuery = await owner.client.get(`${path()}?q=zoe`);
      expect(inQuery.status).toBe(400);
      // Otra empresa no encuentra a los candidatos de esta, ni siquiera por correo exacto.
      const foreign = await other.client.post(`/v1/orgs/${otherOrgId}/candidates/search`, {
        q: candidates[4]?.email ?? '',
      });
      expect(foreign.status).toBe(200);
      expect(candidateListSchema.parse(await foreign.json()).items).toEqual([]);
      // Ni usando la ruta de esta empresa (anti-BOLA).
      const bola = await other.client.post(`${path()}/search`, { q: 'zoe' });
      expect([403, 404]).toContain(bola.status);
      for (const body of [
        { q: 'x'.repeat(101) },
        { q: 'zoe', limit: '10' },
        { q: 'zoe', limit: 101 },
        { q: 'zoe', cursor: 'nope' },
        { q: 'zoe', includeArchived: 'true' },
        { q: 'zoe', other: 1 },
      ]) {
        const res = await owner.client.post(`${path()}/search`, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it('hides archived ones by default and the summary counts only active candidates', async () => {
      const archived = candidates[3];
      await owner.client.post(`${path()}/${archived?.id ?? ''}/archive`);
      const active = await walk(owner.client, path(), 10, candidateListSchema);
      expect(active.ids).not.toContain(archived?.id);
      const all = await walk(
        owner.client,
        `${path()}?includeArchived=true`,
        10,
        candidateListSchema,
      );
      expect(all.ids).toContain(archived?.id);
      const summary = await getPage(owner.client, `${path()}/summary`, candidateSummarySchema);
      expect(summary.total).toBe(candidates.length - 1);
      expect(summary.ready).toBeLessThanOrEqual(summary.total);
      await owner.client.post(`${path()}/${archived?.id ?? ''}/restore`);
    });
  });

  describe('interviews', () => {
    const path = () => `/v1/orgs/${orgId}/interviews`;

    it('pages newest first and filters by candidate, job, lane and decision', async () => {
      const all = await walk(owner.client, path(), 2, interviewListSchema);
      expect(all.ids).toEqual(interviews.map((i) => i.id).reverse());

      const mine = await walk(
        owner.client,
        `${path()}?candidateId=${candidates[0]?.id ?? ''}`,
        1,
        interviewListSchema,
      );
      expect(mine.ids).toEqual([interviews[4]?.id, interviews[0]?.id]);

      const job1 = await walk(
        owner.client,
        `${path()}?jobId=${jobs[1]?.id ?? ''}`,
        3,
        interviewListSchema,
      );
      expect(job1.ids).toEqual(
        interviews
          .slice(0, 4)
          .map((i) => i.id)
          .reverse(),
      );

      // La entrevista descartada se canceló: carril "closed" y decisión REJECTED.
      const closed = await getPage(owner.client, `${path()}?lane=closed`, interviewListSchema);
      expect(closed.items.map((i) => i.id)).toEqual([interviews[4]?.id]);
      const rejectedInvited = await getPage(
        owner.client,
        `${path()}?lane=invited&decision=REJECTED`,
        interviewListSchema,
      );
      expect(rejectedInvited.items).toEqual([]);
      const pending = await walk(
        owner.client,
        `${path()}?decision=PENDING`,
        2,
        interviewListSchema,
      );
      expect(pending.ids).toEqual(
        interviews
          .slice(0, 4)
          .map((i) => i.id)
          .reverse(),
      );
    });

    it('summarizes counts by status and decision for the whole org only', async () => {
      const summary = await getPage(owner.client, `${path()}/summary`, interviewSummarySchema);
      const total = summary.counts.reduce((sum, c) => sum + c.count, 0);
      expect(total).toBe(interviews.length);
      expect(summary.counts).toContainEqual({ status: 'INVITED', decision: 'PENDING', count: 4 });
      expect(summary.counts).toContainEqual({
        status: 'CANCELLED',
        decision: 'REJECTED',
        count: 1,
      });
    });
  });

  describe('jobs', () => {
    const path = () => `/v1/orgs/${orgId}/jobs`;

    it('pages newest first, filters by status and summarizes', async () => {
      const all = await walk(owner.client, path(), 2, jobListSchema);
      expect(all.ids).toEqual(jobs.map((j) => j.id).reverse());
      const open = await walk(owner.client, `${path()}?status=OPEN`, 1, jobListSchema);
      expect(open.ids).toEqual([jobs[2]?.id, jobs[1]?.id]);
      const summary = await getPage(owner.client, `${path()}/summary`, jobSummarySchema);
      expect(summary).toEqual({ total: 3, open: 2 });
    });
  });

  describe('tenant isolation', () => {
    it('a cursor from another org only moves within the caller org', async () => {
      // Cursor emitido para la otra empresa (su primera fila): en esta empresa no trae nada ajeno.
      const foreign = await getPage(
        other.client,
        `/v1/orgs/${otherOrgId}/candidates?limit=1`,
        candidateListSchema,
      );
      const foreignId = foreign.items[0]?.id ?? '';
      const forged = encodePageCursor({ at: new Date('2100-01-01T00:00:00.000Z'), id: foreignId });
      const page = await getPage(
        owner.client,
        `/v1/orgs/${orgId}/candidates?limit=${String(PAGE_LIMIT_MAX)}&cursor=${forged}`,
        candidateListSchema,
      );
      const ids = page.items.map((c) => c.id);
      expect(ids).not.toContain(foreignId);
      expect(ids.sort()).toEqual(candidates.map((c) => c.id).sort());
      for (const list of ['interviews', 'jobs'] as const) {
        const res = await owner.client.get(`/v1/orgs/${orgId}/${list}?cursor=${forged}`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as { items: { id: string }[] };
        expect(body.items.length).toBeGreaterThan(0);
      }
    });

    it('lists and summaries of another org are 403/404 (anti-BOLA)', async () => {
      for (const path of [
        'candidates',
        'candidates/summary',
        'interviews',
        'interviews/summary',
        'jobs',
        'jobs/summary',
      ]) {
        const res = await owner.client.get(`/v1/orgs/${otherOrgId}/${path}`);
        expect([403, 404], path).toContain(res.status);
      }
    });
  });

  describe('input validation', () => {
    const cases = [
      'limit=0',
      `limit=${String(PAGE_LIMIT_MAX + 1)}`,
      'limit=abc',
      'limit=1&limit=2',
      'cursor=not-a-cursor',
      'cursor=%00',
      `cursor=${'A'.repeat(400)}`,
      'page=2',
    ];

    it.each(['candidates', 'interviews', 'jobs'])(
      'rejects bad page params on %s (400)',
      async (list) => {
        for (const query of cases) {
          const res = await owner.client.get(`/v1/orgs/${orgId}/${list}?${query}`);
          expect(res.status, `${list}?${query}`).toBe(400);
          expect(await errorOf(res)).toBe('bad_request');
        }
      },
    );

    it('rejects unknown filters and values (400)', async () => {
      for (const path of [
        'interviews?lane=everything',
        'interviews?decision=hired',
        'interviews?candidateId=1',
        'jobs?status=open',
      ]) {
        const res = await owner.client.get(`/v1/orgs/${orgId}/${path}`);
        expect(res.status, path).toBe(400);
      }
    });
  });
});
