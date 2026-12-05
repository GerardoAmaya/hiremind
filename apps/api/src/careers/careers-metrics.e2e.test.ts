import { randomUUID } from 'node:crypto';
import {
  CAREERS_CONSENT_VERSION,
  type CareersMetrics,
  type CareersSettings,
  type Job,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RATE_LIMITS } from '../common/rate-limit/rate-limit.guard.js';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { TurnstileVerifier } from '../demo/turnstile.js';
import { tinyPdf } from '../test/fake-ai.js';
import { createJob, cvForm } from '../test/hiring-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  TEST_ORIGIN,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import {
  CareersMetricsService,
  COMPANY_PAGE_JOB_ID,
  isLikelyBot,
  shouldCount,
  utcDay,
} from './careers-metrics.service.js';

class PassTurnstile extends TurnstileVerifier {
  override verify(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

describe('careers metrics: bot, DNT and prefetch heuristics', () => {
  it('flags crawlers, automation and empty user agents', () => {
    expect(isLikelyBot(undefined)).toBe(true);
    expect(isLikelyBot('curl/8.4')).toBe(true);
    expect(
      isLikelyBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'),
    ).toBe(true);
    expect(isLikelyBot(`${BROWSER_UA} Chrome-Lighthouse`)).toBe(true);
    expect(isLikelyBot(BROWSER_UA.replace('Chrome/', 'HeadlessChrome/'))).toBe(true);
    expect(isLikelyBot(BROWSER_UA)).toBe(false);
  });

  it('counts people browsing inside chat apps but not their link-preview fetchers', () => {
    const telegramWebview =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 Telegram-Android/11.2.0';
    const whatsappWebview = `${BROWSER_UA} WhatsApp/2.24`;
    expect(isLikelyBot(telegramWebview)).toBe(false);
    expect(isLikelyBot(whatsappWebview)).toBe(false);
    expect(isLikelyBot('WhatsApp/2.23.20.0 A')).toBe(true);
    expect(isLikelyBot('TelegramBot (like TwitterBot)')).toBe(true);
    expect(isLikelyBot('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)')).toBe(true);
    expect(isLikelyBot('Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)')).toBe(
      true,
    );
  });

  it('respects Do Not Track, Global Privacy Control and prefetch hints', () => {
    expect(shouldCount({ userAgent: BROWSER_UA })).toBe(true);
    expect(shouldCount({ userAgent: BROWSER_UA, dnt: '1' })).toBe(false);
    expect(shouldCount({ userAgent: BROWSER_UA, gpc: '1' })).toBe(false);
    expect(shouldCount({ userAgent: BROWSER_UA, purpose: 'prefetch' })).toBe(false);
    expect(shouldCount({ userAgent: BROWSER_UA, secPurpose: 'prefetch;prerender' })).toBe(false);
    expect(shouldCount({ userAgent: BROWSER_UA, dnt: '0' })).toBe(true);
  });
});

describe('careers metrics (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let other: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let slug: string;
  let job: Job;
  let draft: Job;
  let anon: HttpClient;

  const metrics = async (client: HttpClient, org = orgId, days = 7) => {
    const res = await client.get(`/v1/orgs/${org}/careers/metrics?days=${String(days)}`);
    expect(res.status).toBe(200);
    return (await res.json()) as CareersMetrics;
  };

  /** Beacon como lo manda el navegador (same-origin por el rewrite, con UA de navegador). */
  const beacon = (body: unknown, headers: Record<string, string> = {}, s = slug) =>
    fetch(`${t.baseUrl}/v1/careers/${s}/events`, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'user-agent': BROWSER_UA,
        ...headers,
      },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    t = await createTestApp({
      env: { TURNSTILE_SECRET_KEY: 'test-turnstile-secret' },
      turnstile: new PassTurnstile(),
    });
    owner = await registerOrg(t.baseUrl, 'Metrics Org');
    other = await registerOrg(t.baseUrl, 'Other Metrics Org');
    orgId = owner.session.organization.id;
    anon = new HttpClient(t.baseUrl);
    slug = ((await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings)
      .slug;
    job = await createJob(owner.client, orgId, { title: 'Metrics Backend', status: 'OPEN' });
    draft = await createJob(owner.client, orgId, { title: 'Metrics Draft' });
    expect(
      (await owner.client.post(`/v1/orgs/${orgId}/jobs/${job.id}/publish`, { published: true }))
        .status,
    ).toBe(200);
  });

  afterAll(async () => {
    await t.close();
  });

  it('counts company and job page views and apply starts from real browsers', async () => {
    expect((await beacon({ type: 'view' })).status).toBe(204);
    expect((await beacon({ type: 'view', jobId: job.id })).status).toBe(204);
    expect((await beacon({ type: 'view', jobId: job.id })).status).toBe(204);
    expect((await beacon({ type: 'apply_start', jobId: job.id })).status).toBe(204);

    const m = await metrics(owner.client);
    expect(m.totals).toEqual({
      companyViews: 1,
      views: 2,
      applyStarts: 1,
      submissions: 0,
      confirmations: 0,
    });
    expect(m.series).toHaveLength(7);
    expect(m.series.at(-1)).toMatchObject({ day: utcDay(new Date()), companyViews: 1, views: 2 });
    expect(m.jobs.find((row) => row.jobId === job.id)).toMatchObject({
      title: 'Metrics Backend',
      published: true,
      views: 2,
      applyStarts: 1,
    });
  });

  it('answers 204 but does not count bots, DNT, GPC, prefetch or non-public jobs', async () => {
    const before = (await metrics(owner.client)).totals;
    const ignored: [unknown, Record<string, string>][] = [
      [{ type: 'view', jobId: job.id }, { 'user-agent': 'Googlebot/2.1 (+http://google.com/bot)' }],
      [{ type: 'view', jobId: job.id }, { 'user-agent': '' }],
      [{ type: 'view', jobId: job.id }, { dnt: '1' }],
      [{ type: 'view', jobId: job.id }, { 'sec-gpc': '1' }],
      [{ type: 'view', jobId: job.id }, { 'sec-purpose': 'prefetch' }],
      // Borrador (no publicado), vacante inexistente y vacante de OTRA empresa.
      [{ type: 'view', jobId: draft.id }, {}],
      [{ type: 'apply_start', jobId: randomUUID() }, {}],
    ];
    const foreign = await createJob(other.client, other.session.organization.id, {
      title: 'Foreign',
      status: 'OPEN',
    });
    await other.client.post(
      `/v1/orgs/${other.session.organization.id}/jobs/${foreign.id}/publish`,
      {
        published: true,
      },
    );
    ignored.push([{ type: 'view', jobId: foreign.id }, {}]);
    for (const [body, headers] of ignored) {
      expect((await beacon(body, headers)).status).toBe(204);
    }
    // Empresa inexistente: misma respuesta, nada que contar.
    expect((await beacon({ type: 'view' }, {}, 'no-such-company-xyz')).status).toBe(204);
    expect((await metrics(owner.client)).totals).toEqual(before);
    const otherTotals = (await metrics(other.client, other.session.organization.id)).totals;
    expect(otherTotals.views).toBe(0);
  });

  it('rejects anything outside the whitelist', async () => {
    for (const body of [
      {},
      { type: 'click' },
      { type: 'apply_start' },
      { type: 'view', jobId: 'not-a-uuid' },
      { type: 'view', extra: 1 },
      { type: 'view', jobId: job.id, ip: '1.2.3.4' },
    ]) {
      expect((await beacon(body)).status, JSON.stringify(body)).toBe(400);
    }
    // Slug fuera del patrón: 404 sin tocar la base.
    expect((await beacon({ type: 'view' }, {}, 'BAD_SLUG')).status).toBe(404);
  });

  it('counts submissions and email confirmations server-side', async () => {
    const before = (await metrics(owner.client)).totals;
    const email = `metrics-${randomUUID()}@example.test`;
    const form = cvForm(
      {
        name: 'Ana Métricas',
        email,
        consent: 'true',
        consentVersion: CAREERS_CONSENT_VERSION,
        turnstileToken: 'ok',
        locale: 'es',
      },
      { bytes: tinyPdf() },
    );
    expect(
      (await anon.upload(`/v1/careers/${slug}/jobs/${job.id}/applications`, form)).status,
    ).toBe(202);
    let m = await metrics(owner.client);
    expect(m.totals.submissions).toBe(before.submissions + 1);
    expect(m.totals.confirmations).toBe(before.confirmations);

    const token = /\/careers\/confirm#([A-Za-z0-9_-]+)/.exec(
      t.email.lastTo(email)?.text ?? '',
    )?.[1];
    expect(token).toBeDefined();
    expect((await anon.post('/v1/careers/applications/confirm', { token })).status).toBe(200);
    m = await metrics(owner.client);
    expect(m.totals.confirmations).toBe(before.confirmations + 1);
    expect(m.jobs.find((row) => row.jobId === job.id)?.confirmations).toBe(
      before.confirmations + 1,
    );
  });

  it('lets a RECRUITER read it and blocks other organizations (anti-BOLA)', async () => {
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
    expect((await metrics(recruiter)).totals.views).toBeGreaterThan(0);

    // Dueño de OTRA empresa pidiendo las métricas de esta: prohibido, sin datos.
    const foreign = await other.client.get(`/v1/orgs/${orgId}/careers/metrics`);
    expect([403, 404]).toContain(foreign.status);
    expect(JSON.stringify(await foreign.json())).not.toContain('Metrics Backend');
    // Sin sesión: 401.
    expect((await anon.get(`/v1/orgs/${orgId}/careers/metrics`)).status).toBe(401);
    // La otra empresa solo ve lo suyo.
    const own = await metrics(other.client, other.session.organization.id);
    expect(own.jobs.some((row) => row.jobId === job.id)).toBe(false);
  });

  it('validates the window and returns a gap-free series', async () => {
    expect((await owner.client.get(`/v1/orgs/${orgId}/careers/metrics?days=5`)).status).toBe(400);
    expect((await owner.client.get(`/v1/orgs/${orgId}/careers/metrics?foo=1`)).status).toBe(400);
    const m = await metrics(owner.client, orgId, 90);
    expect(m.days).toBe(90);
    expect(m.series).toHaveLength(90);
    expect(m.series[0]?.day).toBe(m.from);
    expect(m.series.at(-1)?.day).toBe(m.to);
    const def = await owner.client.get(`/v1/orgs/${orgId}/careers/metrics`);
    expect(((await def.json()) as CareersMetrics).days).toBe(30);
  });

  it('purges counters older than the retention window only', async () => {
    const old = '2020-01-01';
    const recent = utcDay(new Date(Date.now() - 24 * 60 * 60 * 1000));
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      for (const day of [old, recent]) {
        await pg.query(
          `INSERT INTO "CareersMetric" ("organizationId", "day", "jobId", "pageViews")
           VALUES ($1, $2::date, $3, 5) ON CONFLICT DO NOTHING`,
          [orgId, day, COMPANY_PAGE_JOB_ID],
        );
      }
    });
    // Sin la bandera del barrido, el rol de la app no ve ni borra filas sin empresa en contexto.
    await withPg(TEST_DB.appUrl, async (pg) => {
      const res = await pg.query('DELETE FROM "CareersMetric"');
      expect(res.rowCount).toBe(0);
    });
    const purged = await t.app.get(CareersMetricsService).purgeExpired();
    expect(purged).toBeGreaterThanOrEqual(1);
    const days = await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ day: string }>(
        `SELECT to_char("day", 'YYYY-MM-DD') AS day FROM "CareersMetric"
         WHERE "organizationId" = $1 AND "jobId" = $2`,
        [orgId, COMPANY_PAGE_JOB_ID],
      );
      return rows.map((row) => row.day);
    });
    expect(days).not.toContain(old);
    expect(days).toContain(recent);
  });
});

describe('careers metrics server-side dedupe and body cap (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ rateLimiter: new InMemoryRateLimiter() });
  });

  afterAll(async () => {
    await t.close();
  });

  it('dedupes the same event from the same origin server side (curl cannot inflate counters)', async () => {
    const owner = await registerOrg(t.baseUrl, 'Dedupe Metrics Org');
    const orgId = owner.session.organization.id;
    const slug = (
      (await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings
    ).slug;
    const job = await createJob(owner.client, orgId, { title: 'Dedupe Job', status: 'OPEN' });
    await owner.client.post(`/v1/orgs/${orgId}/jobs/${job.id}/publish`, { published: true });
    const send = (body: unknown) =>
      fetch(`${t.baseUrl}/v1/careers/${slug}/events`, {
        method: 'POST',
        headers: {
          origin: TEST_ORIGIN,
          'content-type': 'application/json',
          'user-agent': BROWSER_UA,
        },
        body: JSON.stringify(body),
      });
    for (let i = 0; i < 3; i += 1) {
      expect((await send({ type: 'view', jobId: job.id })).status).toBe(204);
      expect((await send({ type: 'view' })).status).toBe(204);
    }
    expect((await send({ type: 'apply_start', jobId: job.id })).status).toBe(204);
    expect((await send({ type: 'apply_start', jobId: job.id })).status).toBe(204);
    const res = await owner.client.get(`/v1/orgs/${orgId}/careers/metrics?days=7`);
    const m = (await res.json()) as CareersMetrics;
    expect(m.totals).toMatchObject({ companyViews: 1, views: 1, applyStarts: 1 });
  });

  it('rejects beacon bodies over the size cap with 413', async () => {
    const res = await fetch(`${t.baseUrl}/v1/careers/some-company/events`, {
      method: 'POST',
      headers: {
        origin: TEST_ORIGIN,
        'content-type': 'application/json',
        'user-agent': BROWSER_UA,
      },
      body: JSON.stringify({ type: 'view', pad: 'x'.repeat(1024) }),
    });
    expect(res.status).toBe(413);
  });
});

describe('careers metrics per-IP rate limit (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ rateLimiter: new InMemoryRateLimiter() });
  });

  afterAll(async () => {
    await t.close();
  });

  it('limits beacons per IP with 429', async () => {
    const owner = await registerOrg(t.baseUrl, 'Rate Metrics Org');
    const slug = (
      (await (
        await owner.client.get(`/v1/orgs/${owner.session.organization.id}/careers`)
      ).json()) as CareersSettings
    ).slug;
    const statuses: number[] = [];
    for (let i = 0; i <= RATE_LIMITS.careersEvents.limit; i += 1) {
      const res = await fetch(`${t.baseUrl}/v1/careers/${slug}/events`, {
        method: 'POST',
        headers: {
          origin: TEST_ORIGIN,
          'content-type': 'application/json',
          'user-agent': BROWSER_UA,
        },
        body: JSON.stringify({ type: 'view' }),
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, RATE_LIMITS.careersEvents.limit).every((s) => s === 204)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});
