import { randomInt } from 'node:crypto';
import {
  demoStartResponseSchema,
  DEMO_LIVE_ROUND_SECONDS,
  type DemoStartResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EDGE_CLIENT_IP_HEADER, EDGE_SECRET_HEADER } from '../common/client-ip.js';
import { MemoryStorageService } from '../storage/storage.service.js';
import { redeemTicket, gatewayPost } from '../test/behavioral-fixtures.js';
import { cvForm, tokenFromLink } from '../test/hiring-fixtures.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  TEST_ORIGIN,
  type TestApp,
} from '../test/test-app.js';
import { DemoSweepService } from './demo-sweep.service.js';

const EDGE_SECRET = 'test-only-edge-proxy-secret-with-32-plus-chars';

/** IP ficticia única por test (TEST-NET-3 + aleatorio): los cupos por IP no se pisan entre corridas. */
function randomIp(): string {
  return `203.0.${String(randomInt(0, 255))}.${String(randomInt(1, 255))}`;
}

async function startDemo(
  t: TestApp,
  ip = randomIp(),
  locale: 'es' | 'en' = 'es',
): Promise<{ res: Response; client: HttpClient; body: DemoStartResponse | null }> {
  const client = new HttpClient(t.baseUrl);
  const res = await fetch(`${t.baseUrl}/v1/demo/start`, {
    method: 'POST',
    headers: {
      origin: TEST_ORIGIN,
      'content-type': 'application/json',
      [EDGE_SECRET_HEADER]: EDGE_SECRET,
      [EDGE_CLIENT_IP_HEADER]: ip,
    },
    body: JSON.stringify({ locale }),
  });
  for (const line of res.headers.getSetCookie()) {
    const [pair = '', ...attributes] = line.split(';').map((p) => p.trim());
    const eq = pair.indexOf('=');
    client.cookies.set(pair.slice(0, eq), {
      value: decodeURIComponent(pair.slice(eq + 1)),
      attributes,
    });
  }
  const body = res.status === 201 ? demoStartResponseSchema.parse(await res.json()) : null;
  return { res, client, body };
}

/** Vence la demo ya (como dueño de la base: la app no puede tocar demoExpiresAt). */
async function expireDemo(orgId: string): Promise<void> {
  await withPg(TEST_DB.migrationUrl, (pg) =>
    pg.query(
      `UPDATE "Organization" SET "demoExpiresAt" = now() - interval '1 minute' WHERE id = $1`,
      [orgId],
    ),
  );
}

async function countRows(table: string, orgId: string): Promise<number> {
  return withPg(TEST_DB.migrationUrl, async (pg) => {
    const column = table === 'Organization' ? 'id' : '"organizationId"';
    const res = await pg.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "${table}" WHERE ${column} = $1`,
      [orgId],
    );
    return Number(res.rows[0]?.n ?? '0');
  });
}

describe('public demo (F8)', () => {
  let t: TestApp;
  const storage = new MemoryStorageService();

  beforeAll(async () => {
    t = await createTestApp({
      env: { EDGE_PROXY_SECRET: EDGE_SECRET, DEMO_MAX_PER_IP_PER_DAY: 2 },
      storage,
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('starts a TechTeam Solutions demo with a completed sample interview and a READY report', async () => {
    const { res, client, body } = await startDemo(t);
    expect(res.status).toBe(201);
    if (body === null) throw new Error('no body');
    expect(body.session.organization.name).toBe('TechTeam Solutions');
    expect(body.session.role).toBe('OWNER');
    expect(body.session.organization.demo?.expiresAt).toBe(body.demo.expiresAt);
    expect(body.demo.flags.aiMode).toBe('fixture');
    expect(body.demo.liveRound).toMatchObject({
      limitSeconds: DEMO_LIVE_ROUND_SECONDS,
      remaining: 1,
    });
    const orgId = body.demo.organizationId;

    const session = await client.get('/v1/demo/session');
    expect(session.status).toBe(200);

    const report = await client.get(
      `/v1/orgs/${orgId}/interviews/${body.demo.sampleInterviewId}/report`,
    );
    expect(report.status).toBe(200);
    const reportBody = (await report.json()) as { status: string; score: number | null };
    expect(reportBody.status).toBe('READY');
    expect(reportBody.score).not.toBeNull();

    const grade = await client.get(
      `/v1/orgs/${orgId}/interviews/${body.demo.sampleInterviewId}/grade`,
    );
    expect(grade.status).toBe(200);

    const candidates = await client.get(`/v1/orgs/${orgId}/candidates`);
    const list = (await candidates.json()) as { items?: { email: string }[] } | { email: string }[];
    const items = Array.isArray(list) ? list : (list.items ?? []);
    expect(items.length).toBeGreaterThanOrEqual(5);
    for (const c of items) expect(c.email).toMatch(/@example\.com$/);
  });

  it('never calls a real AI provider for a demo org (canned draft and CV profile)', async () => {
    const { client, body } = await startDemo(t);
    if (body === null) throw new Error('no body');
    const orgId = body.demo.organizationId;
    t.ai.calls.length = 0;

    const draft = await client.post(`/v1/orgs/${orgId}/jobs/draft`, {
      brief: 'Backend engineer for our ticketing API',
      language: 'es',
    });
    expect(draft.status).toBe(200);

    const created = await client.upload(
      `/v1/orgs/${orgId}/candidates`,
      cvForm({ name: 'Persona Demo', email: 'persona.demo@example.com' }),
    );
    expect(created.status).toBe(201);
    await t.queue.drain();

    expect(t.ai.calls.filter((c) => c.organizationId === orgId)).toEqual([]);
  });

  it('blocks external emails, GitHub and member invites inside a demo', async () => {
    const { client, body } = await startDemo(t);
    if (body === null) throw new Error('no body');
    const orgId = body.demo.organizationId;

    const external = await client.upload(
      `/v1/orgs/${orgId}/candidates`,
      cvForm({ name: 'Real Person', email: 'someone@gmail.com' }),
    );
    expect(external.status).toBe(403);
    expect(((await external.json()) as { error: string }).error).toBe('demo_feature_disabled');

    const invite = await client.post(`/v1/orgs/${orgId}/invitations`, {
      email: 'teammate@example.com',
      role: 'RECRUITER',
    });
    expect(invite.status).toBe(403);

    const github = await client.get('/v1/github/install');
    expect([403, 404]).toContain(github.status);
    expect(t.email.sent.filter((m) => m.to.endsWith('@example.com'))).toEqual([]);
  });

  it('isolates demo orgs from real orgs and from each other (anti-BOLA)', async () => {
    const a = await startDemo(t);
    const b = await startDemo(t);
    const real = await registerOrg(t.baseUrl, 'Real Co');
    if (a.body === null || b.body === null) throw new Error('no body');
    const aOrg = a.body.demo.organizationId;

    const cross = await b.client.get(
      `/v1/orgs/${aOrg}/interviews/${a.body.demo.sampleInterviewId}/report`,
    );
    expect(cross.status).toBe(403);
    const fromReal = await real.client.get(`/v1/orgs/${aOrg}/candidates`);
    expect(fromReal.status).toBe(403);
    const toReal = await a.client.get(`/v1/orgs/${real.session.organization.id}/candidates`);
    expect(toReal.status).toBe(403);
    // Una empresa real no tiene sesión de demo.
    const realDemo = await real.client.get('/v1/demo/session');
    expect(realDemo.status).toBe(404);
  });

  it('enforces the per-IP daily limit (persisted, not only in memory)', async () => {
    const ip = randomIp();
    expect((await startDemo(t, ip)).res.status).toBe(201);
    expect((await startDemo(t, ip)).res.status).toBe(201);
    const third = await startDemo(t, ip);
    expect(third.res.status).toBe(429);
    expect(((await third.res.json()) as { error: string }).error).toBe('demo_quota_exceeded');
    // Otra IP sigue pudiendo.
    expect((await startDemo(t)).res.status).toBe(201);
  });

  it('allows exactly one live voice round of 3 minutes', async () => {
    const { client, body } = await startDemo(t);
    if (body === null) throw new Error('no body');
    const orgId = body.demo.organizationId;

    // Rotar el link invalida el anterior.
    const rotated = await client.post('/v1/demo/live-round/link');
    expect(rotated.status).toBe(200);
    const { candidatePath } = (await rotated.json()) as { candidatePath: string };
    const old = new HttpClient(t.baseUrl);
    const oldEnter = await old.post('/v1/candidate/sessions', {
      token: tokenFromLink(body.liveRoundLink.candidatePath),
    });
    expect(oldEnter.status).not.toBe(200);

    const candidate = new HttpClient(t.baseUrl);
    expect(
      (await candidate.post('/v1/candidate/sessions', { token: tokenFromLink(candidatePath) }))
        .status,
    ).toBe(200);
    expect(
      (await candidate.post('/v1/candidate/consent', { accepted: true, consentVersion: '2026-12' }))
        .status,
    ).toBe(200);

    const ticketRes = await candidate.post('/v1/candidate/rounds/behavioral/ticket');
    expect(ticketRes.status).toBe(200);
    const ticket = (await ticketRes.json()) as { ticket: string; maxSeconds: number };
    expect(ticket.maxSeconds).toBeLessThanOrEqual(DEMO_LIVE_ROUND_SECONDS);
    const redeemed = await redeemTicket(t.baseUrl, ticket.ticket);
    expect(redeemed.demo?.maxSeconds).toBe(DEMO_LIVE_ROUND_SECONDS);
    expect(redeemed.maxSeconds).toBeLessThanOrEqual(DEMO_LIVE_ROUND_SECONDS);

    // Segunda ronda: ni ticket nuevo ni link nuevo.
    const second = await candidate.post('/v1/candidate/rounds/behavioral/ticket');
    expect(second.status).toBe(409);
    expect(((await second.json()) as { error: string }).error).toBe('demo_live_round_used');
    const relink = await client.post('/v1/demo/live-round/link');
    expect(relink.status).toBe(409);

    const info = (await (await client.get('/v1/demo/session')).json()) as {
      liveRound: { remaining: number };
    };
    expect(info.liveRound.remaining).toBe(0);
    // El gateway tampoco puede canjear otra vez el mismo ticket.
    const replay = await gatewayPost(t.baseUrl, '/internal/v1/voice/redeem', {
      ticket: ticket.ticket,
    });
    expect(replay.status).not.toBe(200);
    expect(orgId).toBeTruthy();
  });

  it('the sweep deletes an expired demo completely (rows, R2 files and the visitor user)', async () => {
    const { client, body } = await startDemo(t);
    if (body === null) throw new Error('no body');
    const orgId = body.demo.organizationId;
    const created = await client.upload(
      `/v1/orgs/${orgId}/candidates`,
      cvForm({ name: 'Persona Demo', email: 'persona.sweep@example.com' }),
    );
    expect(created.status).toBe(201);
    const filesBefore = storage.objects.size;
    expect(filesBefore).toBeGreaterThan(0);

    const keep = await startDemo(t);
    if (keep.body === null) throw new Error('no body');
    await expireDemo(orgId);

    const result = await t.app.get(DemoSweepService).sweep();
    expect(result.organizations).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBe(0);
    for (const table of ['Organization', 'Interview', 'Candidate', 'Job', 'AuditLog', 'Grade']) {
      expect(await countRows(table, orgId)).toBe(0);
    }
    expect(storage.objects.size).toBeLessThan(filesBefore);
    const users = await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(`SELECT 1 FROM "User" WHERE email = $1`, [body.session.user.email]),
    );
    expect(users.rowCount).toBe(0);
    // La sesión de la demo borrada ya no sirve; la demo vigente sigue intacta.
    expect((await client.get('/v1/auth/me')).status).toBe(401);
    expect(await countRows('Organization', keep.body.demo.organizationId)).toBe(1);
  });
});
