import {
  candidateDeliverableSchema,
  DELIVERABLE_MAX_BYTES,
  type CandidateDeliverable,
  type ProductDeliverable,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupCandidate } from '../test/behavioral-fixtures.js';
import {
  PRODUCT_JOB,
  publishProductChallenge,
  setupRoleCandidate,
} from '../test/roles-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T = unknown>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body as T;
}

/** Entrega válida (cumple los mínimos estrictos de productDeliverableSchema). */
function finalDeliverable(): ProductDeliverable {
  const story = (n: number) => ({
    title: `Pedido anticipado ${String(n)}`,
    narrative: 'Como cliente quiero pedir desde la app para no hacer fila en la mañana.',
    criteria: [
      {
        given: 'un cliente con tarjeta guardada',
        when: 'confirma el pedido',
        then: 'recibe la hora estimada de recogida',
      },
    ],
    backlogRefs: ['B-1', 'B-2'],
    estimate: 'M' as const,
  });
  return {
    stories: [story(1), story(2), story(3)],
    mvp: 'Pedir y pagar por adelantado con hora de recogida en 4 tiendas.',
    prioritizationRationale:
      'Primero lo que reduce la fila de la mañana; después la operación de barra; lo demás queda fuera del piloto.',
    outOfScope: ['Rediseño de la app'],
    risks: ['Saturación de la barra'],
    questionsForStakeholder: ['¿Cuál es la meta de espera en hora pico?'],
  };
}

const put = (client: HttpClient, body: unknown) =>
  client.request('PUT', '/v1/candidate/deliverable/draft', body);

// F5: al cerrarse el reto arranca la calificación en segundo plano, que puede avanzar estos estados.
const CLOSED_INTERVIEW: unknown = expect.stringMatching(/^(GRADING|DEFENSE)$/);
const CLOSED_ROUND: unknown = expect.stringMatching(/^(COMPLETED|EVALUATING|EVALUATED)$/);

describe('candidate deliverable flow (PRODUCT, e2e)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const registered = await registerOrg(t.baseUrl, 'Deliverable Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  async function started() {
    const fixture = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
    const view = candidateDeliverableSchema.parse(
      await json(await fixture.candidate.post('/v1/candidate/deliverable/start')),
    );
    const [row] = await sql<{ id: string }>(
      `SELECT id FROM "Deliverable" WHERE "interviewId" = $1`,
      [fixture.interviewId],
    );
    if (row === undefined) throw new Error('no deliverable');
    return { ...fixture, view, deliverableId: row.id };
  }

  /** Plazo vencido según el reloj del servidor (la base), sin tocar el borrador. */
  async function expire(deliverableId: string): Promise<void> {
    await sql(
      `UPDATE "Deliverable" SET "startedAt" = now() - interval '2 hours',
         "deadlineAt" = now() - interval '1 second' WHERE id = $1`,
      [deliverableId],
    );
  }

  async function statuses(interviewId: string) {
    const [row] = await sql<{ interview: string; round: string | null }>(
      `SELECT i.status AS interview, r.status AS round FROM "Interview" i
         LEFT JOIN "Round" r ON r."interviewId" = i.id AND r.type = 'CHALLENGE' WHERE i.id = $1`,
      [interviewId],
    );
    return row;
  }

  describe('states and start', () => {
    it('404 for CODE challenges; LOCKED until published and the behavioral round ends', async () => {
      const code = await setupCandidate(t, owner, orgId);
      expect((await code.candidate.get('/v1/candidate/deliverable')).status).toBe(404);
      expect((await code.candidate.post('/v1/candidate/deliverable/start')).status).toBe(404);

      const unpublished = await setupRoleCandidate(t, owner, orgId, 'PRODUCT', { publish: false });
      // Sin reto todavía: 404.
      expect((await unpublished.candidate.get('/v1/candidate/deliverable')).status).toBe(404);

      const locked = await setupCandidate(t, owner, orgId, { job: PRODUCT_JOB });
      const res = await owner.get(`/v1/orgs/${orgId}/interviews`);
      const { items } = (await res.json()) as { items: { id: string; jobId: string }[] };
      const jobId = items.find((i) => i.id === locked.interviewId)?.jobId ?? '';
      await publishProductChallenge(t, owner, orgId, jobId);
      const view = await json<CandidateDeliverable>(
        await locked.candidate.get('/v1/candidate/deliverable'),
      );
      expect(view).toMatchObject({ status: 'LOCKED', case: null, draft: null });
      expect((await locked.candidate.post('/v1/candidate/deliverable/start')).status).toBe(409);
    });

    it('READY hides the case; start is idempotent, uses the job minutes and moves the interview', async () => {
      const fixture = await setupRoleCandidate(t, owner, orgId, 'PRODUCT', {
        job: { challengeMinutes: 90 },
      });
      const ready = candidateDeliverableSchema.parse(
        await json(await fixture.candidate.get('/v1/candidate/deliverable')),
      );
      expect(ready).toMatchObject({ status: 'READY', durationMinutes: 90, case: null });
      const summary = await json<{ challenge: unknown }>(
        await fixture.candidate.get('/v1/candidate/interview'),
      );
      expect(summary.challenge).toEqual({
        status: 'READY',
        deadlineAt: null,
        challengeType: 'DELIVERABLE',
        template: 'PRODUCT',
      });

      const before = Date.now();
      const first = candidateDeliverableSchema.parse(
        await json(await fixture.candidate.post('/v1/candidate/deliverable/start')),
      );
      expect(first.status).toBe('IN_PROGRESS');
      const deadline = Date.parse(first.deadlineAt ?? '');
      const startedAt = Date.parse(first.startedAt ?? '');
      expect(startedAt).toBeGreaterThanOrEqual(before - 1_000);
      expect(deadline - startedAt).toBe(90 * 60_000);
      // El caso se ve desde IN_PROGRESS, sin los puntos clave ni los descriptores de la rúbrica.
      expect(first.case?.messyBacklog.length).toBeGreaterThan(0);
      expect(first.case).not.toHaveProperty('expectedInsights');
      expect(first.case?.rubric.every((r) => !('levels' in r))).toBe(true);

      const again = candidateDeliverableSchema.parse(
        await json(await fixture.candidate.post('/v1/candidate/deliverable/start')),
      );
      expect(again.deadlineAt).toBe(first.deadlineAt);
      const rows = await sql<{ n: string }>(
        `SELECT count(*) AS n FROM "Deliverable" WHERE "interviewId" = $1`,
        [fixture.interviewId],
      );
      expect(rows[0]?.n).toBe('1');
      expect(await statuses(fixture.interviewId)).toEqual({
        interview: 'CHALLENGE',
        round: 'IN_PROGRESS',
      });
      // El cierre queda programado al plazo (una sola vez).
      const scheduled = t.queue
        .scheduledJobs()
        .filter(
          (j) =>
            j.name === 'close_challenge' &&
            (j.payload as { deliverableId?: string }).deliverableId !== undefined &&
            j.runAt.getTime() === deadline,
        );
      expect(scheduled).toHaveLength(1);
    });
  });

  describe('draft and submit', () => {
    it('saves partial drafts with server time and validates them as a whitelist', async () => {
      const { candidate } = await started();
      const saved = await json<{ savedAt: string }>(
        await put(candidate, { mvp: 'Solo pre-pedidos', stories: [] }),
      );
      expect(Number.isNaN(Date.parse(saved.savedAt))).toBe(false);
      const view = await json<CandidateDeliverable>(
        await candidate.get('/v1/candidate/deliverable'),
      );
      expect(view).toMatchObject({
        draft: { mvp: 'Solo pre-pedidos', stories: [] },
        savedAt: saved.savedAt,
      });
      // Campos desconocidos o fuera de forma: 400.
      expect((await put(candidate, { mvp: 'x', extra: true })).status).toBe(400);
      expect((await put(candidate, { stories: [{ title: 1 }] })).status).toBe(400);
      expect((await put(candidate, { mvp: 'x'.repeat(2001) })).status).toBe(400);
    });

    it('caps the body at DELIVERABLE_MAX_BYTES (413)', async () => {
      const { candidate } = await started();
      const raw = JSON.stringify({ mvp: 'x', pad: 'y'.repeat(DELIVERABLE_MAX_BYTES) });
      const res = await candidate.request('PUT', '/v1/candidate/deliverable/draft', undefined, raw);
      expect(res.status).toBe(413);
    });

    it('409 before start; submit validates the strict minimums and closes the round', async () => {
      const fixture = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
      expect((await put(fixture.candidate, { mvp: 'x' })).status).toBe(409);
      expect(
        (await fixture.candidate.post('/v1/candidate/deliverable/submit', finalDeliverable()))
          .status,
      ).toBe(409);
      await json(await fixture.candidate.post('/v1/candidate/deliverable/start'));
      // Borrador incompleto: la entrega estricta lo rechaza.
      const incomplete = await fixture.candidate.post('/v1/candidate/deliverable/submit', {
        ...finalDeliverable(),
        stories: finalDeliverable().stories.slice(0, 1),
      });
      expect(incomplete.status).toBe(400);

      const submitted = candidateDeliverableSchema.parse(
        await json(
          await fixture.candidate.post('/v1/candidate/deliverable/submit', finalDeliverable()),
        ),
      );
      expect(submitted.status).toBe('SUBMITTED');
      expect(submitted.draft?.stories).toHaveLength(3);
      expect(await statuses(fixture.interviewId)).toEqual({
        interview: CLOSED_INTERVIEW,
        round: CLOSED_ROUND,
      });
      const [row] = await sql<{ autoSubmitted: boolean }>(
        `SELECT "autoSubmitted" FROM "Deliverable" WHERE "interviewId" = $1`,
        [fixture.interviewId],
      );
      expect(row?.autoSubmitted).toBe(false);
      // Ya entregado: ni borrador ni otra entrega.
      expect((await put(fixture.candidate, { mvp: 'tarde' })).status).toBe(409);
      expect(
        (await fixture.candidate.post('/v1/candidate/deliverable/submit', finalDeliverable()))
          .status,
      ).toBe(409);
    });
  });

  describe('deadline (server time)', () => {
    it('after the deadline draft and submit answer 409 and nothing changes', async () => {
      const { candidate, deliverableId } = await started();
      await json(await put(candidate, { mvp: 'Antes del plazo' }));
      await expire(deliverableId);
      expect((await put(candidate, { mvp: 'Después del plazo' })).status).toBe(409);
      expect(
        (await candidate.post('/v1/candidate/deliverable/submit', finalDeliverable())).status,
      ).toBe(409);
      const [row] = await sql<{ content: { mvp: string } }>(
        `SELECT content FROM "Deliverable" WHERE id = $1`,
        [deliverableId],
      );
      expect(row?.content.mvp).toBe('Antes del plazo');
    });

    it('the scheduled close submits the last saved draft as-is (autoSubmitted)', async () => {
      const { candidate, deliverableId, interviewId } = await started();
      // Borrador que NO cumple los mínimos estrictos: se entrega tal cual.
      await json(await put(candidate, { mvp: 'corto' }));
      // Un cierre que llega antes de hora se reprograma y no entrega nada.
      await t.queue.fireScheduled('close_challenge');
      const [early] = await sql<{ submittedAt: Date | null }>(
        `SELECT "submittedAt" FROM "Deliverable" WHERE id = $1`,
        [deliverableId],
      );
      expect(early?.submittedAt).toBeNull();
      expect(await statuses(interviewId)).toEqual({ interview: 'CHALLENGE', round: 'IN_PROGRESS' });

      await expire(deliverableId);
      await t.queue.fireScheduled('close_challenge');
      const [row] = await sql<{
        submittedAt: Date | null;
        autoSubmitted: boolean;
        content: unknown;
      }>(`SELECT "submittedAt", "autoSubmitted", content FROM "Deliverable" WHERE id = $1`, [
        deliverableId,
      ]);
      expect(row?.submittedAt).not.toBeNull();
      expect(row?.autoSubmitted).toBe(true);
      expect(row?.content).toEqual({ mvp: 'corto' });
      expect(await statuses(interviewId)).toEqual({
        interview: CLOSED_INTERVIEW,
        round: CLOSED_ROUND,
      });
      const view = await json<CandidateDeliverable>(
        await candidate.get('/v1/candidate/deliverable'),
      );
      expect(view.status).toBe('SUBMITTED');
      // Idempotente: otro cierre no vuelve a mover nada ni duplica la auditoría.
      await t.queue.enqueue('close_challenge', { organizationId: orgId, deliverableId });
      await t.queue.drain();
      const logs = await sql<{ n: string }>(
        `SELECT count(*) AS n FROM "AuditLog" WHERE action = 'challenge.submitted' AND "targetId" = $1`,
        [interviewId],
      );
      expect(logs[0]?.n).toBe('1');
    });

    it('if the scheduled close was lost, GET closes an overdue deliverable', async () => {
      const { candidate, deliverableId, interviewId } = await started();
      await expire(deliverableId);
      // El cierre programado sigue en la cola (no ha llegado su hora): la consulta lo adelanta.
      const view = await json<CandidateDeliverable>(
        await candidate.get('/v1/candidate/deliverable'),
      );
      expect(view.status).toBe('SUBMITTED');
      expect(view.submittedAt).not.toBeNull();
      expect(await statuses(interviewId)).toEqual({
        interview: CLOSED_INTERVIEW,
        round: CLOSED_ROUND,
      });
    });
  });

  describe('anti-BOLA and RLS', () => {
    it('a candidate only reaches the deliverable of their own interview', async () => {
      const a = await started();
      await json(await put(a.candidate, { mvp: 'Secreto de A' }));
      // Otra empresa y otro candidato: su sesión nunca alcanza el entregable de A.
      const other = await registerOrg(t.baseUrl, 'Other Deliverable Org');
      const b = await setupRoleCandidate(t, other.client, other.session.organization.id, 'PRODUCT');
      const bView = await json<CandidateDeliverable>(
        await b.candidate.get('/v1/candidate/deliverable'),
      );
      expect(bView).toMatchObject({ status: 'READY', draft: null });
      expect(JSON.stringify(bView)).not.toContain('Secreto de A');
      // B no ha iniciado: guardar le responde 409 y no toca el borrador de A.
      expect((await put(b.candidate, { mvp: 'B intenta escribir' })).status).toBe(409);
      const [row] = await sql<{ content: { mvp: string } }>(
        `SELECT content FROM "Deliverable" WHERE id = $1`,
        [a.deliverableId],
      );
      expect(row?.content.mvp).toBe('Secreto de A');
      // Sin sesión de candidato (anónimo o cookie del reclutador): 401.
      for (const client of [new HttpClient(t.baseUrl), owner]) {
        expect((await client.get('/v1/candidate/deliverable')).status).toBe(401);
        expect((await put(client, { mvp: 'x' })).status).toBe(401);
        expect((await client.post('/v1/candidate/deliverable/start')).status).toBe(401);
        expect(
          (await client.post('/v1/candidate/deliverable/submit', finalDeliverable())).status,
        ).toBe(401);
      }
    });

    it('RLS hides deliverables from the app role without org context', async () => {
      await withPg(TEST_DB.appUrl, async (pg) => {
        const { rows } = await pg.query<{ n: string }>('SELECT count(*) AS n FROM "Deliverable"');
        expect(rows[0]?.n).toBe('0');
      });
      const total = await sql<{ n: string }>('SELECT count(*) AS n FROM "Deliverable"');
      expect(Number(total[0]?.n)).toBeGreaterThan(0);
    });
  });
});
