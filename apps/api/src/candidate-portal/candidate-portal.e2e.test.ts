import { AUTH_COOKIES, CANDIDATE_SESSION_COOKIE, type CandidateInterview } from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { SAMPLE_PROFILE } from '../test/fake-ai.js';
import {
  createCandidate,
  createInterview,
  createJob,
  tokenFromLink,
} from '../test/hiring-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

describe('candidate magic link and session (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;

  /** Crea vacante + candidato + entrevista y devuelve el token del magic link. */
  async function invite(): Promise<{ interviewId: string; token: string; candidateId: string }> {
    const job = await createJob(owner.client, orgId, {
      language: 'en',
      title: 'Fullstack Dev',
      template: 'FULLSTACK',
      challengeMinutes: 75,
      behavioralPersonaId: '00000000-0000-7000-8000-00000000f202',
      defensePersonaId: '00000000-0000-7000-8000-00000000f204',
    });
    const candidate = await createCandidate(owner.client, orgId, { name: 'Carla Muestra' });
    const interview = await createInterview(owner.client, orgId, job.id, candidate.id);
    return {
      interviewId: interview.id,
      token: tokenFromLink(interview.devOnlyMagicLink),
      candidateId: candidate.id,
    };
  }

  async function enter(token: string): Promise<{ client: HttpClient; res: Response }> {
    const client = new HttpClient(t.baseUrl);
    const res = await client.post('/v1/candidate/sessions', { token });
    return { client, res };
  }

  beforeAll(async () => {
    t = await createTestApp();
    t.ai.respond('cv_profile', () => SAMPLE_PROFILE);
    owner = await registerOrg(t.baseUrl, 'Portal Org');
    orgId = owner.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('exchanges the link for a scoped hm_cs session with the candidate view only', async () => {
    const { interviewId, token } = await invite();
    await t.queue.drain();
    const { client, res } = await enter(token);
    expect(res.status).toBe(200);
    const view = (await res.json()) as CandidateInterview & Record<string, unknown>;
    expect(view).toEqual({
      interviewId,
      status: 'INVITED',
      candidateName: 'Carla Muestra',
      organizationName: 'Portal Org',
      jobTitle: 'Fullstack Dev',
      language: 'en',
      challengeMinutes: 75,
      // Qué sigue a la ronda conductual (CHALLENGE por defecto).
      evaluationMode: 'CHALLENGE',
      behavioralPersona: { name: 'Lucía', avatarUrl: null },
      consentRequired: true,
      linkExpiresAt: view.linkExpiresAt,
      // F3: estado de la ronda conductual (aún no existe).
      behavioral: { status: 'PENDING', reconnectsLeft: 2 },
      // F4: la vacante aún no tiene reto.
      challenge: null,
    });
    // Nada interno: ni pesos, ni perfil, ni email, ni ids de otras entidades.
    const raw = JSON.stringify(view);
    for (const leak of ['weights', 'profile', 'email', 'candidateId', 'organizationId', 'magic']) {
      expect(raw).not.toContain(leak);
    }

    const cookie = client.cookies.get(CANDIDATE_SESSION_COOKIE);
    expect(cookie).toBeDefined();
    const attrs = cookie?.attributes.map((a) => a.toLowerCase()) ?? [];
    expect(attrs).toContain('httponly');
    expect(attrs).toContain('samesite=lax');
    expect(attrs).toContain('path=/api/v1/candidate');
    expect(attrs.some((a) => a.startsWith('expires='))).toBe(true);
    // Fuera de producción no es Secure (localhost http); en producción sí (ver abajo).
    expect(attrs).not.toContain('secure');
    // No crea sesión de empresa.
    expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);

    const again = await client.get('/v1/candidate/interview');
    expect(again.status).toBe(200);
    expect(((await again.json()) as CandidateInterview).interviewId).toBe(interviewId);
  });

  it('the link is reusable until it expires', async () => {
    const { token } = await invite();
    expect((await enter(token)).res.status).toBe(200);
    expect((await enter(token)).res.status).toBe(200);
  });

  it('rejects unknown, malformed and missing tokens with 401/400', async () => {
    expect((await enter('A'.repeat(43))).res.status).toBe(401);
    expect((await enter('not a token !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!')).res.status).toBe(401);
    const client = new HttpClient(t.baseUrl);
    expect((await client.post('/v1/candidate/sessions', {})).status).toBe(400);
    expect((await client.get('/v1/candidate/interview')).status).toBe(401);
  });

  it('records consent (INVITED -> CONSENTED) once, with the version and an audit entry', async () => {
    const { interviewId, token } = await invite();
    const { client } = await enter(token);
    const bad = await client.post('/v1/candidate/consent', {
      accepted: false,
      consentVersion: '1',
    });
    expect(bad.status).toBe(400);

    const res = await client.post('/v1/candidate/consent', {
      accepted: true,
      consentVersion: '2026-12',
    });
    expect(res.status).toBe(200);
    const view = (await res.json()) as CandidateInterview;
    expect(view.status).toBe('CONSENTED');
    expect(view.consentRequired).toBe(false);
    // Repetir es idempotente: no hay segunda transición ni segunda auditoría.
    expect(
      (await client.post('/v1/candidate/consent', { accepted: true, consentVersion: '2026-12' }))
        .status,
    ).toBe(200);

    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ consentVersion: string; consentedAt: Date | null }>(
        'SELECT "consentVersion", "consentedAt" FROM "Interview" WHERE id = $1',
        [interviewId],
      );
      expect(rows[0]?.consentVersion).toBe('2026-12');
      expect(rows[0]?.consentedAt).not.toBeNull();
      const audit = await pg.query(
        `SELECT 1 FROM "AuditLog" WHERE action = 'interview.consented' AND "targetId" = $1`,
        [interviewId],
      );
      expect(audit.rowCount).toBe(1);
    });

    // El reclutador ve el consentimiento.
    const list = (await (await owner.client.get(`/v1/orgs/${orgId}/interviews`)).json()) as {
      items: { id: string; status: string; consentedAt: string | null }[];
    };
    const mine = list.items.find((i) => i.id === interviewId);
    expect(mine?.status).toBe('CONSENTED');
    expect(mine?.consentedAt).not.toBeNull();
  });

  it('an expired link answers 401 and moves the interview to EXPIRED', async () => {
    const { interviewId, token } = await invite();
    const { client } = await enter(token);
    await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(
        `UPDATE "Interview" SET "linkExpiresAt" = now() - interval '1 minute' WHERE id = $1`,
        [interviewId],
      ),
    );
    expect((await enter(token)).res.status).toBe(401);
    // La sesión ya emitida tampoco sirve.
    expect((await client.get('/v1/candidate/interview')).status).toBe(401);
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ status: string }>(
        'SELECT status FROM "Interview" WHERE id = $1',
        [interviewId],
      );
      expect(rows[0]?.status).toBe('EXPIRED');
      const audit = await pg.query(
        `SELECT 1 FROM "AuditLog" WHERE action = 'interview.expired' AND "targetId" = $1`,
        [interviewId],
      );
      expect(audit.rowCount).toBe(1);
    });
  });

  it('an expired link of an interview already in progress is denied without changing state', async () => {
    const { interviewId, token } = await invite();
    await withPg(TEST_DB.migrationUrl, (pg) =>
      pg.query(
        `UPDATE "Interview" SET status = 'CHALLENGE', "linkExpiresAt" = now() - interval '1 minute' WHERE id = $1`,
        [interviewId],
      ),
    );
    expect((await enter(token)).res.status).toBe(401);
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ status: string }>(
        'SELECT status FROM "Interview" WHERE id = $1',
        [interviewId],
      );
      expect(rows[0]?.status).toBe('CHALLENGE');
    });
  });

  it('resend invalidates the old link AND the sessions created with it', async () => {
    const { interviewId, token } = await invite();
    const { client: oldSession } = await enter(token);
    const res = await owner.client.post(`/v1/orgs/${orgId}/interviews/${interviewId}/resend`);
    const newToken = tokenFromLink(
      ((await res.json()) as { devOnlyMagicLink: string }).devOnlyMagicLink,
    );

    expect((await enter(token)).res.status).toBe(401);
    expect((await oldSession.get('/v1/candidate/interview')).status).toBe(401);
    const { client: fresh, res: ok } = await enter(newToken);
    expect(ok.status).toBe(200);
    expect((await fresh.get('/v1/candidate/interview')).status).toBe(200);
  });

  it('a cancelled interview closes the link and any open session', async () => {
    const { interviewId, token } = await invite();
    const { client } = await enter(token);
    await owner.client.post(`/v1/orgs/${orgId}/interviews/${interviewId}/cancel`);
    expect((await client.get('/v1/candidate/interview')).status).toBe(401);
    expect((await enter(token)).res.status).toBe(401);
    expect(
      (await client.post('/v1/candidate/consent', { accepted: true, consentVersion: '1' })).status,
    ).toBe(401);
  });

  it('hm_cs is not an org session and hm_at is not a candidate session', async () => {
    const { token } = await invite();
    const { client } = await enter(token);
    // Con la cookie del candidato no se entra a rutas de empresa.
    const asOrg = new HttpClient(t.baseUrl);
    const cs = client.cookies.get(CANDIDATE_SESSION_COOKIE);
    if (cs) asOrg.cookies.set(AUTH_COOKIES.access, cs);
    expect((await asOrg.get(`/v1/orgs/${orgId}/candidates`)).status).toBe(401);
    // Con el access token de empresa no se entra a rutas del candidato.
    const asCandidate = new HttpClient(t.baseUrl);
    const at = owner.client.cookies.get(AUTH_COOKIES.access);
    if (at) asCandidate.cookies.set(CANDIDATE_SESSION_COOKIE, at);
    expect((await asCandidate.get('/v1/candidate/interview')).status).toBe(401);
  });

  it('candidate consent requires an allowed Origin (CSRF)', async () => {
    const { token } = await invite();
    const { client } = await enter(token);
    const noOrigin = new HttpClient(t.baseUrl, null);
    const cs = client.cookies.get(CANDIDATE_SESSION_COOKIE);
    if (cs) noOrigin.cookies.set(CANDIDATE_SESSION_COOKIE, cs);
    expect(
      (await noOrigin.post('/v1/candidate/consent', { accepted: true, consentVersion: '1' }))
        .status,
    ).toBe(403);
  });
});

describe('candidate session hardening', () => {
  it('sets a Secure cookie in production', async () => {
    const t = await createTestApp({ env: { NODE_ENV: 'production' } });
    try {
      const o = await registerOrg(t.baseUrl, 'Prod portal');
      const id = o.session.organization.id;
      const job = await createJob(o.client, id);
      const candidate = await createCandidate(o.client, id);
      await createInterview(o.client, id, job.id, candidate.id);
      const link = /\/i\/([A-Za-z0-9_-]{43})/.exec(t.email.lastTo(candidate.email)?.text ?? '');
      const client = new HttpClient(t.baseUrl);
      const res = await client.post('/v1/candidate/sessions', { token: link?.[1] });
      expect(res.status).toBe(200);
      const attrs = client.cookies.get(CANDIDATE_SESSION_COOKIE)?.attributes ?? [];
      expect(attrs.map((a) => a.toLowerCase())).toContain('secure');
    } finally {
      await t.close();
    }
  });

  it('rate-limits the link exchange per IP', async () => {
    const t = await createTestApp({ rateLimiter: new InMemoryRateLimiter() });
    try {
      const client = new HttpClient(t.baseUrl);
      const statuses: number[] = [];
      for (let i = 0; i < 21; i += 1) {
        statuses.push(
          (await client.post('/v1/candidate/sessions', { token: 'B'.repeat(43) })).status,
        );
      }
      expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
      expect(statuses[20]).toBe(429);
    } finally {
      await t.close();
    }
  });
});
