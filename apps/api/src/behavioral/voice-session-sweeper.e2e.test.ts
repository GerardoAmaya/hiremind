import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  completeBody,
  completeSession,
  redeemTicket,
  requestTicket,
  runSession,
  setupCandidate,
} from '../test/behavioral-fixtures.js';
import { SAMPLE_PROFILE } from '../test/fake-ai.js';
import { createTestApp, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { CloudTasksTokenVerifier } from '../queue/cloud-tasks-oidc.js';
import { CloudTasksJobQueue } from '../queue/cloud-tasks.js';
import {
  ACTIVE_SESSION_EXPIRY_MS,
  ISSUED_SESSION_EXPIRY_MS,
  VoiceSessionSweeper,
} from './voice-session-sweeper.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

interface SessionRow {
  id: string;
  status: string;
  endReason: string | null;
  durationMs: number;
}

const session = async (id: string) =>
  (
    await sql<SessionRow>(
      `SELECT id, status::text AS status, "endReason"::text AS "endReason", "durationMs"
       FROM "VoiceSession" WHERE id = $1`,
      [id],
    )
  )[0];

const roundStatus = async (interviewId: string) =>
  (
    await sql<{ status: string }>(
      `SELECT status::text AS status FROM "Round" WHERE "interviewId" = $1 AND type = 'BEHAVIORAL'`,
      [interviewId],
    )
  )[0]?.status;

/** Envejece una sesión (dueño de la base): como si el ticket o el canje fueran de hace `ms`. */
async function age(id: string, column: 'issuedAt' | 'redeemedAt', ms: number): Promise<void> {
  await sql(
    `UPDATE "VoiceSession" SET "${column}" = now() - ($2 || ' milliseconds')::interval WHERE id = $1`,
    [id, String(ms)],
  );
}

describe('voice session sweeper (e2e)', () => {
  let t: TestApp;
  let sweeper: VoiceSessionSweeper;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp();
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
    sweeper = t.app.get(VoiceSessionSweeper);
    owner = await registerOrg(t.baseUrl, 'Sweep Org');
    orgId = owner.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('expires an ISSUED ticket past its TTL without spending a reconnection', async () => {
    const { candidate, interviewId } = await setupCandidate(t, owner.client, orgId);
    const { ticket } = await requestTicket(candidate);
    const [row] = await sql<{ id: string }>(
      `SELECT v.id FROM "VoiceSession" v JOIN "Round" r ON r.id = v."roundId" WHERE r."interviewId" = $1`,
      [interviewId],
    );
    if (row === undefined) throw new Error('no session');
    await age(row.id, 'issuedAt', ISSUED_SESSION_EXPIRY_MS + 60_000);

    await sweeper.sweep();
    expect(await session(row.id)).toBeUndefined();
    // El ticket ya no se puede canjear y la ronda no cambió.
    await expect(redeemTicket(t.baseUrl, ticket)).rejects.toThrow(/redeem failed: 401/);
    expect(await roundStatus(interviewId)).toBe('PENDING');
    const view = (await (await candidate.get('/v1/candidate/interview')).json()) as {
      behavioral: { reconnectsLeft: number };
    };
    expect(view.behavioral.reconnectsLeft).toBe(2);
  });

  it('closes a stale ACTIVE session as disconnected; the round stays open for a reconnect', async () => {
    const { candidate, interviewId } = await setupCandidate(t, owner.client, orgId);
    const { ticket } = await requestTicket(candidate);
    const redeemed = await redeemTicket(t.baseUrl, ticket);
    await age(redeemed.voiceSessionId, 'redeemedAt', ACTIVE_SESSION_EXPIRY_MS + 60_000);

    await sweeper.sweep();
    expect(await session(redeemed.voiceSessionId)).toMatchObject({
      status: 'ENDED',
      endReason: 'disconnected',
      durationMs: 0,
    });
    expect(await roundStatus(interviewId)).toBe('IN_PROGRESS');
    const audit = await sql(
      `SELECT 1 FROM "AuditLog" WHERE action = 'voice_session.expired' AND "targetId" = $1 AND "organizationId" = $2`,
      [redeemed.voiceSessionId, orgId],
    );
    expect(audit).toHaveLength(1);

    // Un `complete` tardío del gateway es un no-op (idempotente), y el candidato puede reconectar.
    const late = await completeSession(t.baseUrl, redeemed.voiceSessionId, completeBody());
    expect(late.status).toBe(202);
    expect((await session(redeemed.voiceSessionId))?.endReason).toBe('disconnected');
    await requestTicket(candidate);

    // Idempotente: una segunda corrida no vuelve a tocar la sesión.
    await sweeper.sweep();
    const audits = await sql(
      `SELECT 1 FROM "AuditLog" WHERE action = 'voice_session.expired' AND "targetId" = $1`,
      [redeemed.voiceSessionId],
    );
    expect(audits).toHaveLength(1);
  });

  it('closes the round like `complete` would when no reconnections are left', async () => {
    const { candidate, interviewId } = await setupCandidate(t, owner.client, orgId);
    await runSession(t, candidate, { endReason: 'disconnected', durationMs: 30_000 });
    await runSession(t, candidate, { endReason: 'disconnected', durationMs: 30_000 });
    const { ticket } = await requestTicket(candidate);
    const last = await redeemTicket(t.baseUrl, ticket);
    await age(last.voiceSessionId, 'redeemedAt', ACTIVE_SESSION_EXPIRY_MS + 60_000);

    await sweeper.sweep();
    await t.queue.drain();
    expect(await session(last.voiceSessionId)).toMatchObject({ status: 'ENDED' });
    // Cerrada y evaluada (sin respuestas del candidato, la evaluación vacía no llama a la IA).
    expect(await roundStatus(interviewId)).toBe('EVALUATED');
  });

  it('leaves fresh ISSUED and ACTIVE sessions untouched', async () => {
    const issued = await setupCandidate(t, owner.client, orgId);
    await requestTicket(issued.candidate);
    const active = await setupCandidate(t, owner.client, orgId);
    const redeemed = await redeemTicket(t.baseUrl, (await requestTicket(active.candidate)).ticket);
    // Casi en el límite, pero sin pasarlo.
    await age(redeemed.voiceSessionId, 'redeemedAt', ACTIVE_SESSION_EXPIRY_MS - 60_000);

    await sweeper.sweep();
    const rows = await sql<{ status: string }>(
      `SELECT v.status::text AS status FROM "VoiceSession" v JOIN "Round" r ON r.id = v."roundId"
       WHERE r."interviewId" = ANY($1::uuid[])`,
      [[issued.interviewId, active.interviewId]],
    );
    expect(rows.map((r) => r.status).sort()).toEqual(['ACTIVE', 'ISSUED']);
    expect(await roundStatus(active.interviewId)).toBe('IN_PROGRESS');
  });

  it('respects the org boundary: each org is closed in its own context, fresh ones stay', async () => {
    const other = await registerOrg(t.baseUrl, 'Sweep Other Org');
    const otherOrg = other.session.organization.id;
    const a = await setupCandidate(t, owner.client, orgId);
    const b = await setupCandidate(t, other.client, otherOrg);
    const bFresh = await setupCandidate(t, other.client, otherOrg);
    const aSession = await redeemTicket(t.baseUrl, (await requestTicket(a.candidate)).ticket);
    const bSession = await redeemTicket(t.baseUrl, (await requestTicket(b.candidate)).ticket);
    const bFreshSession = await redeemTicket(
      t.baseUrl,
      (await requestTicket(bFresh.candidate)).ticket,
    );
    await age(aSession.voiceSessionId, 'redeemedAt', ACTIVE_SESSION_EXPIRY_MS + 60_000);
    await age(bSession.voiceSessionId, 'redeemedAt', ACTIVE_SESSION_EXPIRY_MS + 60_000);

    await sweeper.sweep();
    expect((await session(aSession.voiceSessionId))?.status).toBe('ENDED');
    expect((await session(bSession.voiceSessionId))?.status).toBe('ENDED');
    expect((await session(bFreshSession.voiceSessionId))?.status).toBe('ACTIVE');
    // Cada cierre queda auditado en la empresa dueña de la sesión, nunca en otra.
    const audits = await sql<{ targetId: string; organizationId: string }>(
      `SELECT "targetId", "organizationId" FROM "AuditLog"
       WHERE action = 'voice_session.expired' AND "targetId" = ANY($1::text[])`,
      [[aSession.voiceSessionId, bSession.voiceSessionId]],
    );
    expect(new Map(audits.map((r) => [r.targetId, r.organizationId]))).toEqual(
      new Map([
        [aSession.voiceSessionId, orgId],
        [bSession.voiceSessionId, otherOrg],
      ]),
    );
  });

  it('the scan flag only opens in-flight sessions, read-only, to the app role (RLS)', async () => {
    const { candidate } = await setupCandidate(t, owner.client, orgId);
    const redeemed = await redeemTicket(t.baseUrl, (await requestTicket(candidate)).ticket);
    await withPg(TEST_DB.appUrl, async (pg) => {
      // Sin bandera ni empresa: nada visible.
      const none = await pg.query('SELECT 1 FROM "VoiceSession"');
      expect(none.rowCount).toBe(0);
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.voice_sweep_scan', 'on', true)");
      const visible = await pg.query<{ status: string }>(
        'SELECT DISTINCT status::text AS status FROM "VoiceSession"',
      );
      expect(visible.rows.map((r) => r.status).sort()).not.toContain('ENDED');
      expect(visible.rows.length).toBeGreaterThan(0);
      // Con la bandera no se puede escribir: UPDATE y DELETE no ven ninguna fila.
      const updated = await pg.query(`UPDATE "VoiceSession" SET "durationMs" = 1 WHERE id = $1`, [
        redeemed.voiceSessionId,
      ]);
      expect(updated.rowCount).toBe(0);
      const deleted = await pg.query('DELETE FROM "VoiceSession" WHERE id = $1', [
        redeemed.voiceSessionId,
      ]);
      expect(deleted.rowCount).toBe(0);
      // Las demás tablas siguen cerradas.
      const rounds = await pg.query('SELECT 1 FROM "Round"');
      expect(rounds.rowCount).toBe(0);
      await pg.query('ROLLBACK');
    });
  });

  describe('job route', () => {
    it('does not exist with the inline queue (404)', async () => {
      const res = await fetch(`${t.baseUrl}/internal/v1/jobs/sweep-voice-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${'a'.repeat(40)}` },
        body: '{}',
      });
      expect(res.status).toBe(404);
    });

    it('with Cloud Scheduler: requires the OIDC token and runs the sweep', async () => {
      const TOKEN = 'valid-oidc-token-for-sweep-0123456789';
      class FakeVerifier extends CloudTasksTokenVerifier {
        verify(token: string): Promise<boolean> {
          return Promise.resolve(token === TOKEN);
        }
      }
      const prod = await createTestApp({
        jobQueue: new CloudTasksJobQueue({
          queue: 'projects/hm-test/locations/us-central1/queues/jobs',
          serviceAccountEmail: 'tasks@hm-test.iam.gserviceaccount.com',
          publicUrl: 'https://api.example.run.app',
          fetch: () => Promise.reject(new Error('no network')),
        }),
        cloudTasksVerifier: new FakeVerifier(),
      });
      try {
        prod.ai.respond('cv_profile', () => SAMPLE_PROFILE);
        const o = await registerOrg(prod.baseUrl, 'Sweep Route Org');
        const id = o.session.organization.id;
        const { candidate } = await setupCandidate(prod, o.client, id);
        const redeemed = await redeemTicket(prod.baseUrl, (await requestTicket(candidate)).ticket);
        await age(redeemed.voiceSessionId, 'redeemedAt', ACTIVE_SESSION_EXPIRY_MS + 60_000);

        const call = (token: string, body?: string) =>
          fetch(`${prod.baseUrl}/internal/v1/jobs/sweep-voice-sessions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            ...(body === undefined ? {} : { body }),
          });
        expect((await call('x'.repeat(40), '{}')).status).toBe(401);
        expect((await session(redeemed.voiceSessionId))?.status).toBe('ACTIVE');
        // Un cuerpo con campos extra no corre nada (lista blanca).
        expect((await call(TOKEN, '{"orgId":"x"}')).status).toBe(204);
        expect((await session(redeemed.voiceSessionId))?.status).toBe('ACTIVE');
        expect((await call(TOKEN, '{}')).status).toBe(204);
        expect((await session(redeemed.voiceSessionId))?.status).toBe('ENDED');
        // Sin cuerpo también vale (y no hay nada más que cerrar).
        expect((await call(TOKEN)).status).toBe(204);
      } finally {
        await prod.close();
      }
    });
  });
});
