import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  reportShareCreatedSchema,
  reportShareListSchema,
  sharedReportViewSchema,
  voiceRedeemResponseSchema,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RATE_LIMITS } from '../common/rate-limit/rate-limit.guard.js';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { completeBody, completeSession, redeemTicket } from '../test/behavioral-fixtures.js';
import { setupRoleCandidate } from '../test/roles-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { RetentionService } from './retention.service.js';

/**
 * Compartir el informe: enlace de solo lectura que vence. Solo se guarda el hash del token;
 * vencido, revocado o desconocido dan el mismo 404; anti-BOLA; "borrar mis datos" y la purga por
 * retención matan los enlaces; rate limit al crear y al abrir. Nunca llama a una IA real.
 */

const DEMO = resolve(import.meta.dirname, '../../../../demo-solutions');
const GENERIC_404 = { error: 'not_found', message: 'Link not available' };
const VIEW = '/v1/public/report-shares/view';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body as T;
}

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

interface State {
  t: TestApp;
  owner: HttpClient;
  orgId: string;
  deliverable: unknown;
}

/** PRODUCT de punta a punta (conductual, entrega, defensa) hasta el informe READY. */
async function completedProduct(s: State, owner = s.owner, orgId = s.orgId) {
  const { t } = s;
  const { candidate, interviewId, jobId } = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
  await json(await candidate.post('/v1/candidate/deliverable/start'));
  await json(await candidate.post('/v1/candidate/deliverable/submit', s.deliverable));
  await t.queue.drain();
  const ticket = await json<VoiceTicketResponse>(
    await candidate.post('/v1/candidate/rounds/defense/ticket'),
  );
  const redeemed = voiceRedeemResponseSchema.parse(await redeemTicket(t.baseUrl, ticket.ticket));
  const res = await completeSession(
    t.baseUrl,
    redeemed.voiceSessionId,
    completeBody({
      endReason: 'completed',
      durationMs: 60_000,
      segments: [
        { speaker: 'interviewer', text: '¿Por qué esa historia?', startMs: 0, endMs: 2_000 },
        {
          speaker: 'candidate',
          text: 'Priorizamos pedir y pagar porque baja la fila desde el primer día.',
          startMs: 3_000,
          endMs: 7_000,
        },
      ],
    }),
  );
  expect(res.status).toBe(202);
  await t.queue.drain();
  return { candidate, interviewId, jobId };
}

const sharesUrl = (orgId: string, interviewId: string) =>
  `/v1/orgs/${orgId}/interviews/${interviewId}/report/shares`;

function setup(options: Parameters<typeof createTestApp>[0] = {}) {
  const state = {} as State;
  let n = 0;
  beforeAll(async () => {
    state.t = await createTestApp({
      ...options,
      env: { CHALLENGE_GEN_SOURCE: 'fixture', GRADING_AI_SOURCE: 'fixture', ...options.env },
    });
    state.deliverable = JSON.parse(
      await readFile(resolve(DEMO, 'product-cafe-altura/deliverable.json'), 'utf8'),
    ) as unknown;
  });
  beforeEach(async () => {
    n += 1;
    const registered = await registerOrg(state.t.baseUrl, `Share Org ${String(n)}`);
    state.owner = registered.client;
    state.orgId = registered.session.organization.id;
  });
  afterAll(async () => {
    await state.t.close();
  });
  return state;
}

async function createShare(
  s: State,
  interviewId: string,
  expiresInDays = 7,
  extra: { includeDecision?: boolean } = {},
) {
  return reportShareCreatedSchema.parse(
    await json(
      await s.owner.post(sharesUrl(s.orgId, interviewId), { expiresInDays, ...extra }),
      201,
    ),
  );
}

describe('report share links (e2e)', () => {
  const s = setup();

  it('creates a link that stores only the token hash and opens a read-only view without PII', async () => {
    const { interviewId } = await completedProduct(s);
    const created = await createShare(s, interviewId, 7);
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.status).toBe('active');
    const days = (Date.parse(created.expiresAt) - Date.parse(created.createdAt)) / 86_400_000;
    expect(days).toBe(7);

    // Solo el SHA-256 en la base; el token no aparece en ninguna columna ni en la bitácora.
    const rows = await sql<Record<string, unknown>>(
      `SELECT * FROM "ReportShare" WHERE "interviewId" = $1`,
      [interviewId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(sha256(created.token));
    expect(JSON.stringify(rows)).not.toContain(created.token);
    const audits = await sql<{ action: string; after: unknown }>(
      `SELECT action, after FROM "AuditLog" WHERE "organizationId" = $1 AND action LIKE 'report.share%'`,
      [s.orgId],
    );
    expect(audits.map((a) => a.action)).toEqual(['report.share_created']);
    expect(JSON.stringify(audits)).not.toContain(created.token);
    expect(JSON.stringify(audits)).not.toContain(sha256(created.token));

    // Vista pública sin sesión: sin datos internos ni PII más allá del nombre.
    const anon = new HttpClient(s.t.baseUrl);
    const res = await anon.post(VIEW, { token: created.token });
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    const body = await json<Record<string, unknown>>(res);
    const view = sharedReportViewSchema.parse(body);
    expect(Object.keys(body).sort()).toEqual(
      [
        'candidate',
        'decidedAt',
        'decision',
        'expiresAt',
        'generatedAt',
        'job',
        'evaluationMode',
        'language',
        'missingParts',
        'narrative',
        'needsHumanReview',
        'organizationName',
        'parts',
        'renormalized',
        'score',
        'template',
        'verdict',
      ].sort(),
    );
    expect(Object.keys(view.candidate)).toEqual(['name']);
    expect(view).toMatchObject({ decision: 'PENDING', decidedAt: null });
    expect(JSON.stringify(body)).not.toMatch(/@example\.test|aiCallIds|promptRef|cvKey|email/);
    expect(view.parts.length).toBeGreaterThan(0);
    expect(view.organizationName).toMatch(/^Share Org/);

    // Acceso contado sin IP.
    const [counted] = await sql<{ viewCount: number; lastViewedAt: Date | null }>(
      `SELECT "viewCount", "lastViewedAt" FROM "ReportShare" WHERE "interviewId" = $1`,
      [interviewId],
    );
    expect(counted?.viewCount).toBe(1);
    expect(counted?.lastViewedAt).not.toBeNull();
    const list = reportShareListSchema.parse(
      await json(await s.owner.get(sharesUrl(s.orgId, interviewId))),
    );
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: created.id, status: 'active', viewCount: 1 });
    expect(JSON.stringify(list)).not.toContain(created.token);
  });

  it('a link created without includeDecision never reveals the hiring decision', async () => {
    const { interviewId } = await completedProduct(s);
    const created = await createShare(s, interviewId, 7);
    expect(created.includeDecision).toBe(false);
    for (const decision of ['REJECTED', 'PENDING', 'HIRED'] as const) {
      await json(
        await s.owner.post(`/v1/orgs/${s.orgId}/interviews/${interviewId}/decision`, {
          decision,
          ...(decision === 'PENDING' ? {} : { reason: 'nota interna' }),
        }),
      );
      const anon = new HttpClient(s.t.baseUrl);
      const body = await json<Record<string, unknown>>(
        await anon.post(VIEW, { token: created.token }),
      );
      expect(sharedReportViewSchema.parse(body)).toMatchObject({
        decision: 'PENDING',
        decidedAt: null,
      });
      expect(JSON.stringify(body)).not.toContain('nota interna');
    }
    const [row] = await sql<{ includeDecision: boolean }>(
      `SELECT "includeDecision" FROM "ReportShare" WHERE id = $1`,
      [created.id],
    );
    expect(row?.includeDecision).toBe(false);
  });

  it('shows the hiring decision and its date, never the internal reason or who decided', async () => {
    const { interviewId } = await completedProduct(s);
    const created = await createShare(s, interviewId, 7, { includeDecision: true });
    expect(created.includeDecision).toBe(true);
    const listed = reportShareListSchema.parse(
      await json(await s.owner.get(sharesUrl(s.orgId, interviewId))),
    );
    expect(listed.items[0]).toMatchObject({ id: created.id, includeDecision: true });
    const SECRET = 'motivo-interno-que-no-sale-xyz';
    await json(
      await s.owner.post(`/v1/orgs/${s.orgId}/interviews/${interviewId}/decision`, {
        decision: 'HIRED',
        reason: SECRET,
      }),
    );
    const anon = new HttpClient(s.t.baseUrl);
    const body = await json<Record<string, unknown>>(
      await anon.post(VIEW, { token: created.token }),
    );
    const view = sharedReportViewSchema.parse(body);
    expect(view.decision).toBe('HIRED');
    expect(view.decidedAt).not.toBeNull();
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toMatch(/decisionReason|decidedBy/);
    const [decider] = await sql<{ decidedById: string }>(
      `SELECT "decidedById" FROM "Interview" WHERE id = $1`,
      [interviewId],
    );
    expect(decider?.decidedById).toBeTruthy();
    expect(raw).not.toContain(decider?.decidedById ?? 'none');

    // Deshacer: vuelve a "sin decisión" y sin fecha.
    await json(
      await s.owner.post(`/v1/orgs/${s.orgId}/interviews/${interviewId}/decision`, {
        decision: 'PENDING',
      }),
    );
    const undone = sharedReportViewSchema.parse(
      await json(await anon.post(VIEW, { token: created.token })),
    );
    expect(undone).toMatchObject({ decision: 'PENDING', decidedAt: null });
  });

  it('expired, revoked, unknown and malformed tokens get the same generic 404', async () => {
    const { interviewId } = await completedProduct(s);
    const expired = await createShare(s, interviewId, 1);
    const revoked = await createShare(s, interviewId, 30);
    // Vencido: se corre en el tiempo (creado hace 2 días, vencido hace 1).
    await sql(
      `UPDATE "ReportShare" SET "createdAt" = now() - interval '2 days', "expiresAt" = now() - interval '1 day' WHERE id = $1`,
      [expired.id],
    );
    expect((await s.owner.delete(`${sharesUrl(s.orgId, interviewId)}/${revoked.id}`)).status).toBe(
      204,
    );
    // Revocar otra vez es idempotente.
    expect((await s.owner.delete(`${sharesUrl(s.orgId, interviewId)}/${revoked.id}`)).status).toBe(
      204,
    );

    const anon = new HttpClient(s.t.baseUrl);
    const tokens = [
      expired.token,
      revoked.token,
      `${revoked.token.slice(0, 42)}${revoked.token.endsWith('A') ? 'B' : 'A'}`,
      'short',
      '../../etc/passwd',
      'x'.repeat(256),
    ];
    for (const token of tokens) {
      const res = await anon.post(VIEW, { token });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual(GENERIC_404);
    }
    // Body fuera de la lista blanca: 400 (sin tocar la base).
    expect((await anon.post(VIEW, { token: revoked.token, extra: 1 })).status).toBe(400);
    expect((await anon.post(VIEW, {})).status).toBe(400);

    const list = reportShareListSchema.parse(
      await json(await s.owner.get(sharesUrl(s.orgId, interviewId))),
    );
    expect(list.items.map((i) => i.status).sort()).toEqual(['expired', 'revoked']);
    const audits = await sql<{ action: string }>(
      `SELECT action FROM "AuditLog" WHERE "organizationId" = $1 AND action LIKE 'report.share%' ORDER BY "createdAt"`,
      [s.orgId],
    );
    expect(audits.map((a) => a.action)).toEqual([
      'report.share_created',
      'report.share_created',
      'report.share_revoked',
    ]);
  });

  it('validates the request in a whitelist and needs a READY report', async () => {
    const { interviewId } = await completedProduct(s);
    const url = sharesUrl(s.orgId, interviewId);
    for (const body of [
      { expiresInDays: 2 },
      { expiresInDays: '7' },
      {},
      { expiresInDays: 7, x: 1 },
      { expiresInDays: 7, includeDecision: 'yes' },
    ]) {
      expect((await s.owner.post(url, body)).status).toBe(400);
    }
    // Entrevista sin informe: 404.
    const pending = await setupRoleCandidate(s.t, s.owner, s.orgId, 'PRODUCT');
    expect(
      (await s.owner.post(sharesUrl(s.orgId, pending.interviewId), { expiresInDays: 7 })).status,
    ).toBe(404);
    // Informe que no está READY: 409.
    await sql(`UPDATE "Report" SET status = 'GENERATING' WHERE "interviewId" = $1`, [interviewId]);
    expect((await s.owner.post(url, { expiresInDays: 7 })).status).toBe(409);
    await sql(`UPDATE "Report" SET status = 'READY' WHERE "interviewId" = $1`, [interviewId]);
    // Un enlace vivo deja de abrir si el informe vuelve a armarse.
    const live = await createShare(s, interviewId);
    await sql(`UPDATE "Report" SET status = 'PENDING' WHERE "interviewId" = $1`, [interviewId]);
    expect((await new HttpClient(s.t.baseUrl).post(VIEW, { token: live.token })).status).toBe(404);
  });

  it('anti-BOLA: another org, anonymous clients and candidates never manage the links', async () => {
    const { interviewId, candidate } = await completedProduct(s);
    const share = await createShare(s, interviewId);
    const other = await registerOrg(s.t.baseUrl, `Share Intruder ${randomUUID().slice(0, 6)}`);
    const otherOrg = other.session.organization.id;
    for (const org of [s.orgId, otherOrg]) {
      const expected = org === otherOrg ? 404 : 403;
      const url = sharesUrl(org, interviewId);
      expect((await other.client.post(url, { expiresInDays: 7 })).status).toBe(expected);
      expect((await other.client.get(url)).status).toBe(expected);
      expect((await other.client.delete(`${url}/${share.id}`)).status).toBe(expected);
    }
    // Un enlace de la entrevista A no se revoca por la ruta de otra entrevista de la misma empresa.
    const b = await completedProduct(s);
    expect((await s.owner.delete(`${sharesUrl(s.orgId, b.interviewId)}/${share.id}`)).status).toBe(
      404,
    );
    const anon = new HttpClient(s.t.baseUrl);
    expect((await anon.get(sharesUrl(s.orgId, interviewId))).status).toBe(401);
    expect((await anon.post(sharesUrl(s.orgId, interviewId), { expiresInDays: 7 })).status).toBe(
      401,
    );
    expect((await candidate.get(sharesUrl(s.orgId, interviewId))).status).toBe(401);
    expect((await s.owner.delete(`${sharesUrl(s.orgId, interviewId)}/not-a-uuid`)).status).toBe(
      404,
    );
    // Nada cambió: el enlace sigue vivo y abre.
    expect((await anon.post(VIEW, { token: share.token })).status).toBe(200);
  });

  it('caps the active links per report', async () => {
    const { interviewId } = await completedProduct(s);
    for (let i = 0; i < 10; i += 1) await createShare(s, interviewId, 1);
    expect((await s.owner.post(sharesUrl(s.orgId, interviewId), { expiresInDays: 7 })).status).toBe(
      409,
    );
  });

  it('"delete my data" kills the links at once and blocks new ones', async () => {
    const { interviewId, candidate } = await completedProduct(s);
    const share = await createShare(s, interviewId);
    await json(await candidate.post('/v1/candidate/data-deletion', { confirm: 'DELETE' }), 202);
    const [left] = await sql<{ n: string }>(
      `SELECT count(*) AS n FROM "ReportShare" WHERE "interviewId" = $1`,
      [interviewId],
    );
    expect(left?.n).toBe('0');
    expect((await new HttpClient(s.t.baseUrl).post(VIEW, { token: share.token })).status).toBe(404);
    expect((await s.owner.post(sharesUrl(s.orgId, interviewId), { expiresInDays: 7 })).status).toBe(
      409,
    );
  });

  it('retention purge deletes the links of the purged interview', async () => {
    const { interviewId } = await completedProduct(s);
    const share = await createShare(s, interviewId);
    const summary = await s.t.app
      .get(RetentionService)
      .purgeInterview(s.orgId, interviewId, 'retention');
    expect(summary.purged).toBe(true);
    const [left] = await sql<{ n: string }>(
      `SELECT count(*) AS n FROM "ReportShare" WHERE "interviewId" = $1`,
      [interviewId],
    );
    expect(left?.n).toBe('0');
    expect((await new HttpClient(s.t.baseUrl).post(VIEW, { token: share.token })).status).toBe(404);
    const [purged] = await sql<{ after: { shareLinks: number } }>(
      `SELECT after FROM "AuditLog" WHERE action = 'interview.data_purged' AND "targetId" = $1`,
      [interviewId],
    );
    expect(purged?.after.shareLinks).toBe(1);
  });

  it('RLS: the app role cannot read share rows without the org or the exact hash', async () => {
    const { interviewId } = await completedProduct(s);
    const share = await createShare(s, interviewId);
    const rows = await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      const none = await pg.query(`SELECT id FROM "ReportShare"`);
      await pg.query(`SELECT set_config('app.lookup_hash', $1, true)`, [sha256(share.token)]);
      const byHash = await pg.query(`SELECT id FROM "ReportShare"`);
      await pg.query('ROLLBACK');
      return { none: none.rowCount, byHash: byHash.rowCount };
    });
    expect(rows).toEqual({ none: 0, byHash: 1 });
  });
});

describe('report share rate limits (e2e)', () => {
  const s = setup({ rateLimiter: new InMemoryRateLimiter() });

  it('limits link creation per user and the public view per IP', async () => {
    const url = sharesUrl(s.orgId, randomUUID());
    const { limit } = RATE_LIMITS.reportShareCreate;
    // El guard cuenta antes de validar el body: basta con pedidos inválidos.
    for (let i = 0; i < limit; i += 1) {
      expect((await s.owner.post(url, { expiresInDays: 2 })).status).toBe(400);
    }
    expect((await s.owner.post(url, { expiresInDays: 7 })).status).toBe(429);

    const anon = new HttpClient(s.t.baseUrl);
    for (let i = 0; i < RATE_LIMITS.reportShareView.limit; i += 1) {
      expect((await anon.post(VIEW, { token: 'nope' })).status).toBe(404);
    }
    expect((await anon.post(VIEW, { token: 'nope' })).status).toBe(429);
  });
});
