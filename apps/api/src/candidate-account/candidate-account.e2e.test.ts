import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  AUTH_COOKIES,
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED,
  CANDIDATE_ACCOUNT_COOKIES,
  CANDIDATE_SESSION_COOKIE,
  CAREERS_CONSENT_VERSION,
  CV_MAX_BYTES,
  GOOGLE_COOKIES,
  candidateAccountAppliedSchema,
  candidateAccountProfileSchema,
  candidateApplicationListSchema,
  candidateDataExportSchema,
  candidateMagicLinkPreviewSchema,
  candidateProfileProposalSchema,
  candidateSessionSchema,
  candidateVerifiedSchema,
  type Application,
  type ApplicationInvited,
  type CandidateAccountProfile,
  type CareersMetrics,
  type CareersSettings,
  type Job,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TokenService } from '../auth/token.service.js';
import { CareersSweepService } from '../careers/careers-sweep.service.js';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { TurnstileVerifier } from '../demo/turnstile.js';
import type { MemoryStorageService } from '../storage/storage.service.js';
import { tinyPdf } from '../test/fake-ai.js';
import { pdfWithLinks } from '../test/pdf-fixtures.js';
import { FakeGoogleOidcClient, googleSubject } from '../test/fake-google.js';
import {
  createCandidate,
  createInterview,
  createJob,
  cvForm,
  tokenFromLink,
} from '../test/hiring-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  TEST_ORIGIN,
  type TestApp,
  uniqueEmail,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

class FakeTurnstile extends TurnstileVerifier {
  override verify(_secret: string, token: string): Promise<boolean> {
    return Promise.resolve(token === 'valid-token');
  }
}

const CLIENT_ID = '1234567890-test.apps.googleusercontent.com';
const ENV = {
  TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
};

const EXTRACTION = {
  name: 'Ana Aspirante',
  headline: 'Backend developer',
  summary: 'Builds APIs with TypeScript and PostgreSQL.',
  location: 'San Salvador, El Salvador',
  phone: '+503 7000 0000',
  links: ['https://github.com/ana', 'javascript:alert(1)', 'https://ana.dev', 'ftp://x.test'],
  languages: ['Español (nativo)', 'English (C1)', 'english (c1)'],
  documentLanguage: 'es',
};

function magicToken(text: string | undefined): string {
  const match = /\/candidate\/verify#([A-Za-z0-9_-]+)/.exec(text ?? '');
  if (match?.[1] === undefined) throw new Error('No magic link');
  return match[1];
}

/** Copia del cliente con las mismas cookies (peticiones simultáneas con la misma sesión). */
function cloneClient(client: HttpClient, baseUrl: string): HttpClient {
  const copy = new HttpClient(baseUrl);
  for (const [name, cookie] of client.cookies) copy.cookies.set(name, cookie);
  return copy;
}

async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query(query, params)).rows as T[]);
}

const PROFILE_INPUT = {
  name: 'Ana Aspirante',
  phone: '+503 7000 0000',
  location: 'San Salvador',
  headline: 'Backend developer',
  summary: 'APIs, PostgreSQL and good tests.',
  links: ['https://github.com/ana'],
  languages: ['Español', 'English (C1)'],
  locale: 'es',
};

describe('candidate accounts (e2e)', () => {
  let t: TestApp;
  let google: FakeGoogleOidcClient;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;
  let slug: string;
  let job: Job;
  const storage = () => t.storage as MemoryStorageService;

  async function requestLink(client: HttpClient, email: string, extra: object = {}) {
    return client.post('/v1/candidate-auth/magic-link', {
      email,
      locale: 'es',
      consent: true,
      consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
      ...extra,
    });
  }

  /** Entra con link mágico y devuelve el cliente con las cookies de candidato. */
  async function signIn(
    email = uniqueEmail('cand'),
  ): Promise<{ client: HttpClient; email: string }> {
    const client = new HttpClient(t.baseUrl);
    expect((await requestLink(client, email)).status).toBe(202);
    const res = await client.post('/v1/candidate-auth/magic-link/verify', {
      token: magicToken(t.email.lastTo(email)?.text),
    });
    expect(res.status).toBe(200);
    return { client, email };
  }

  async function uploadCv(
    client: HttpClient,
    bytes = tinyPdf('account cv'),
    language: 'es' | 'en' = 'es',
  ) {
    return client.upload(`/v1/candidate-account/cv/${language}`, cvForm({}, { bytes }));
  }

  async function accountId(email: string): Promise<string> {
    const [row] = await sql<{ id: string }>('SELECT id FROM "CandidateAccount" WHERE email = $1', [
      email,
    ]);
    return row?.id ?? '';
  }

  /** Llaves de R2 de los CV de la cuenta por idioma (dueño de la base, sin RLS). */
  async function cvKeys(email: string): Promise<Partial<Record<'es' | 'en', string>>> {
    const rows = await sql<{ language: 'es' | 'en'; key: string }>(
      `SELECT c.language, c.key FROM "CandidateAccountCv" c
       JOIN "CandidateAccount" a ON a.id = c."candidateAccountId" WHERE a.email = $1`,
      [email],
    );
    return Object.fromEntries(rows.map((row) => [row.language, row.key]));
  }

  /** Bytes del CV que recibió la empresa (para saber qué CV se copió al aplicar). */
  async function orgCvText(email: string): Promise<string> {
    const [cand] = await sql<{ cvKey: string }>(
      'SELECT "cvKey" FROM "Candidate" WHERE "organizationId" = $1 AND email = $2',
      [orgId, email],
    );
    return Buffer.from(storage().objects.get(cand?.cvKey ?? '')?.body ?? []).toString('latin1');
  }

  async function applyWith(client: HttpClient, jobId = job.id, extra: object = {}) {
    return client.post(`/v1/careers/${slug}/jobs/${jobId}/applications/account`, {
      consent: true,
      consentVersion: CAREERS_CONSENT_VERSION,
      motivation: 'Quiero construir APIs.',
      turnstileToken: 'valid-token',
      locale: 'es',
      ...extra,
    });
  }

  beforeAll(async () => {
    google = new FakeGoogleOidcClient();
    t = await createTestApp({ env: ENV, turnstile: new FakeTurnstile(), googleOidc: google });
    owner = await registerOrg(t.baseUrl, 'Accounts Org');
    orgId = owner.session.organization.id;
    slug = ((await (await owner.client.get(`/v1/orgs/${orgId}/careers`)).json()) as CareersSettings)
      .slug;
    job = await createJob(owner.client, orgId, { title: 'Account Backend' });
    expect(
      (await owner.client.post(`/v1/orgs/${orgId}/jobs/${job.id}/publish`, { published: true }))
        .status,
    ).toBe(200);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(() => {
    t.ai.reset();
  });

  describe('magic link', () => {
    it('answers the same for any email and stores only the token hash', async () => {
      const email = uniqueEmail('neutral');
      const client = new HttpClient(t.baseUrl);
      const res = await requestLink(client, email, { returnTo: '/careers/x' });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ status: 'sent' });
      const token = magicToken(t.email.lastTo(email)?.text);
      const rows = await sql<{ tokenHash: string; returnTo: string | null }>(
        'SELECT "tokenHash", "returnTo" FROM "CandidateMagicLink" WHERE email = $1',
        [email],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0]?.tokenHash).not.toContain(token);
      expect(rows[0]?.returnTo).toBe('/careers/x');
      // Sin cuenta todavía: pedir el link no crea nada.
      expect(await sql('SELECT 1 FROM "CandidateAccount" WHERE email = $1', [email])).toHaveLength(
        0,
      );
    });

    it('requires the versioned consent and whitelists the body', async () => {
      const client = new HttpClient(t.baseUrl);
      const email = uniqueEmail('consent');
      expect((await requestLink(client, email, { consent: false })).status).toBe(400);
      expect((await requestLink(client, email, { consentVersion: 'old' })).status).toBe(400);
      expect((await requestLink(client, email, { role: 'OWNER' })).status).toBe(400);
      expect(t.email.lastTo(email)).toBeUndefined();
    });

    it('creates the account with hardened cookies; the link is single use', async () => {
      const email = uniqueEmail('single');
      const client = new HttpClient(t.baseUrl);
      await requestLink(client, email, { returnTo: '/app/jobs' });
      const token = magicToken(t.email.lastTo(email)?.text);
      const res = await client.post('/v1/candidate-auth/magic-link/verify', { token });
      expect(res.status).toBe(200);
      const verified = candidateVerifiedSchema.parse(await res.json());
      expect(verified.account.email).toBe(email);
      // /app no es un destino de candidato: se usa el de por defecto.
      expect(verified.returnTo).toBe('/candidate/profile');
      const access = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.access);
      const refresh = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.refresh);
      expect(access?.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/']),
      );
      expect(refresh?.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/candidate-auth']),
      );
      // La pista de sesión es legible (sin HttpOnly) y no lleva secreto.
      const hint = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.hint);
      expect(hint?.value).toBe('1');
      expect(hint?.attributes).not.toContain('HttpOnly');
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);

      const again = await new HttpClient(t.baseUrl).post('/v1/candidate-auth/magic-link/verify', {
        token,
      });
      expect(again.status).toBe(400);
      const rows = await sql<{ consentVersion: string; hasEmailSignIn: boolean }>(
        'SELECT "consentVersion", "hasEmailSignIn" FROM "CandidateAccount" WHERE email = $1',
        [email],
      );
      expect(rows).toEqual([
        { consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION, hasEmailSignIn: true },
      ]);
    });

    it('rejects expired links and invalidates older unused links', async () => {
      const email = uniqueEmail('expiry');
      const client = new HttpClient(t.baseUrl);
      await requestLink(client, email);
      const first = magicToken(t.email.lastTo(email)?.text);
      await requestLink(client, email);
      const second = magicToken(t.email.lastTo(email)?.text);
      expect(
        (await client.post('/v1/candidate-auth/magic-link/verify', { token: first })).status,
      ).toBe(400);
      await sql(
        `UPDATE "CandidateMagicLink" SET "expiresAt" = now() - interval '1 second' WHERE email = $1`,
        [email],
      );
      expect(
        (await client.post('/v1/candidate-auth/magic-link/verify', { token: second })).status,
      ).toBe(400);
      expect(client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.access)).toBe(false);
      // El barrido borra los vencidos.
      await t.app.get(CareersSweepService).sweep();
      expect(
        await sql('SELECT 1 FROM "CandidateMagicLink" WHERE email = $1', [email]),
      ).toHaveLength(0);
    });

    it('without the consent box: signs in an existing account, asks consent to create one', async () => {
      const email = uniqueEmail('noconsent');
      const client = new HttpClient(t.baseUrl);
      const bare = { email, locale: 'es' };
      expect((await client.post('/v1/candidate-auth/magic-link', bare)).status).toBe(202);
      const token = magicToken(t.email.lastTo(email)?.text);
      // Cuenta nueva sin aviso: la vista previa lo pide y el canje no crea nada ni consume el link.
      const preview = candidateMagicLinkPreviewSchema.parse(
        await (await client.post('/v1/candidate-auth/magic-link/preview', { token })).json(),
      );
      expect(preview.consentRequired).toBe(true);
      expect((await client.post('/v1/candidate-auth/magic-link/verify', { token })).status).toBe(
        400,
      );
      expect(await sql('SELECT 1 FROM "CandidateAccount" WHERE email = $1', [email])).toHaveLength(
        0,
      );
      // Acepta el aviso en la pantalla de canje: se crea con la versión vigente.
      const created = await client.post('/v1/candidate-auth/magic-link/verify', {
        token,
        consent: true,
        consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
      });
      expect(created.status).toBe(200);
      const [row] = await sql<{ consentVersion: string }>(
        'SELECT "consentVersion" FROM "CandidateAccount" WHERE email = $1',
        [email],
      );
      expect(row?.consentVersion).toBe(CANDIDATE_ACCOUNT_CONSENT_VERSION);

      // De vuelta, ya con cuenta: entra sin marcar la casilla.
      const again = new HttpClient(t.baseUrl);
      expect((await again.post('/v1/candidate-auth/magic-link', bare)).status).toBe(202);
      const second = magicToken(t.email.lastTo(email)?.text);
      expect(
        candidateMagicLinkPreviewSchema.parse(
          await (
            await again.post('/v1/candidate-auth/magic-link/preview', { token: second })
          ).json(),
        ).consentRequired,
      ).toBe(false);
      expect(
        (await again.post('/v1/candidate-auth/magic-link/verify', { token: second })).status,
      ).toBe(200);
    });

    it('accepts every accepted notice version (rollout) and stores the one that was sent', async () => {
      const storedVersion = async (email: string) =>
        (
          await sql<{ consentVersion: string }>(
            'SELECT "consentVersion" FROM "CandidateAccount" WHERE email = $1',
            [email],
          )
        )[0]?.consentVersion;
      for (const consentVersion of CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED) {
        // Casilla marcada al pedir el link.
        const email = uniqueEmail('rollout');
        const client = new HttpClient(t.baseUrl);
        expect((await requestLink(client, email, { consentVersion })).status).toBe(202);
        const token = magicToken(t.email.lastTo(email)?.text);
        expect((await client.post('/v1/candidate-auth/magic-link/verify', { token })).status).toBe(
          200,
        );
        expect(await storedVersion(email)).toBe(consentVersion);

        // Casilla marcada en la pantalla de canje.
        const late = uniqueEmail('rollout-late');
        const other = new HttpClient(t.baseUrl);
        await other.post('/v1/candidate-auth/magic-link', { email: late, locale: 'es' });
        const lateToken = magicToken(t.email.lastTo(late)?.text);
        expect(
          (
            await other.post('/v1/candidate-auth/magic-link/verify', {
              token: lateToken,
              consent: true,
              consentVersion: 'candidate-account-1999-01',
            })
          ).status,
        ).toBe(400);
        expect(
          (
            await other.post('/v1/candidate-auth/magic-link/verify', {
              token: lateToken,
              consent: true,
              consentVersion,
            })
          ).status,
        ).toBe(200);
        expect(await storedVersion(late)).toBe(consentVersion);
      }

      // Cuenta con una versión que vuelve a marcar la casilla con otra aceptada: queda la enviada.
      const [first, second] = CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED;
      const email = uniqueEmail('rollout-switch');
      const client = new HttpClient(t.baseUrl);
      await requestLink(client, email, { consentVersion: first });
      await client.post('/v1/candidate-auth/magic-link/verify', {
        token: magicToken(t.email.lastTo(email)?.text),
      });
      expect(await storedVersion(email)).toBe(first);
      await requestLink(client, email, { consentVersion: second });
      expect(
        (
          await client.post('/v1/candidate-auth/magic-link/verify', {
            token: magicToken(t.email.lastTo(email)?.text),
          })
        ).status,
      ).toBe(200);
      expect(await storedVersion(email)).toBe(second);
    });

    it('previews the masked email without consuming the link', async () => {
      const email = uniqueEmail('preview');
      const client = new HttpClient(t.baseUrl);
      await requestLink(client, email);
      const token = magicToken(t.email.lastTo(email)?.text);
      const res = await client.post('/v1/candidate-auth/magic-link/preview', { token });
      expect(res.status).toBe(200);
      const preview = candidateMagicLinkPreviewSchema.parse(await res.json());
      expect(preview).toEqual({ email: 'p***@e***.test', consentRequired: false });
      expect(JSON.stringify(preview)).not.toContain(email);
      // Sin sesión ni consumo: el canje sigue funcionando después.
      expect(client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.access)).toBe(false);
      expect((await client.post('/v1/candidate-auth/magic-link/verify', { token })).status).toBe(
        200,
      );
      expect((await client.post('/v1/candidate-auth/magic-link/preview', { token })).status).toBe(
        400,
      );
      expect(
        (await client.post('/v1/candidate-auth/magic-link/preview', { token: 'b'.repeat(43) }))
          .status,
      ).toBe(400);
    });

    it('two concurrent verifies of the same link issue a single session', async () => {
      const email = uniqueEmail('race-verify');
      await requestLink(new HttpClient(t.baseUrl), email);
      const token = magicToken(t.email.lastTo(email)?.text);
      const statuses = await Promise.all(
        [0, 1].map(
          async () =>
            (
              await new HttpClient(t.baseUrl).post('/v1/candidate-auth/magic-link/verify', {
                token,
              })
            ).status,
        ),
      );
      expect(statuses.sort()).toEqual([200, 400]);
      const tokens = await sql(
        `SELECT 1 FROM "CandidateRefreshToken" r JOIN "CandidateAccount" a ON a.id = r."candidateAccountId"
         WHERE a.email = $1`,
        [email],
      );
      expect(tokens).toHaveLength(1);
    });

    it('rejects malformed and unknown tokens', async () => {
      const client = new HttpClient(t.baseUrl);
      expect(
        (await client.post('/v1/candidate-auth/magic-link/verify', { token: 'x' })).status,
      ).toBe(400);
      expect(
        (
          await client.post('/v1/candidate-auth/magic-link/verify', {
            token: 'a'.repeat(43),
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('session and refresh rotation', () => {
    it('rotates the refresh token and revokes the family on reuse', async () => {
      const { client } = await signIn();
      const oldRefresh = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.refresh)?.value ?? '';
      const rotated = await client.post('/v1/candidate-auth/refresh');
      expect(rotated.status).toBe(200);
      const newRefresh = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.refresh)?.value ?? '';
      expect(newRefresh).not.toBe(oldRefresh);

      const attacker = new HttpClient(t.baseUrl);
      attacker.cookies.set(CANDIDATE_ACCOUNT_COOKIES.refresh, {
        value: oldRefresh,
        attributes: [],
      });
      const reuse = await attacker.post('/v1/candidate-auth/refresh');
      expect(reuse.status).toBe(401);
      expect(((await reuse.json()) as { message: string }).message).toBe('Session revoked');
      // La familia entera quedó revocada: el token legítimo tampoco sirve.
      expect((await client.post('/v1/candidate-auth/refresh')).status).toBe(401);
    });

    it('two concurrent refreshes: only one rotates', async () => {
      const { client } = await signIn();
      const statuses = await Promise.all(
        [0, 1].map(
          async () =>
            (await cloneClient(client, t.baseUrl).post('/v1/candidate-auth/refresh')).status,
        ),
      );
      expect(statuses.sort()).toEqual([200, 401]);
    });

    it('logout revokes the session', async () => {
      const { client } = await signIn();
      const refresh = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.refresh)?.value ?? '';
      expect((await client.post('/v1/candidate-auth/logout')).status).toBe(204);
      expect(client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.access)).toBe(false);
      expect(client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.hint)).toBe(false);
      const replay = new HttpClient(t.baseUrl);
      replay.cookies.set(CANDIDATE_ACCOUNT_COOKIES.refresh, { value: refresh, attributes: [] });
      expect((await replay.post('/v1/candidate-auth/refresh')).status).toBe(401);
    });

    it('rejects an expired refresh token', async () => {
      const { client, email } = await signIn();
      await sql(
        `UPDATE "CandidateRefreshToken" SET "expiresAt" = now() - interval '1 second'
         WHERE "candidateAccountId" = (SELECT id FROM "CandidateAccount" WHERE email = $1)`,
        [email],
      );
      expect((await client.post('/v1/candidate-auth/refresh')).status).toBe(401);
    });
  });

  describe('realm isolation', () => {
    it('a candidate session never authorizes org endpoints', async () => {
      const { client } = await signIn();
      const access = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.access)?.value ?? '';
      expect((await client.get('/v1/auth/me')).status).toBe(401);
      expect((await client.get(`/v1/orgs/${orgId}/applications`)).status).toBe(401);
      // Ni siquiera puesto en la cookie de empresa.
      const forged = new HttpClient(t.baseUrl);
      forged.cookies.set(AUTH_COOKIES.access, { value: access, attributes: [] });
      expect((await forged.get('/v1/auth/me')).status).toBe(401);
      expect((await forged.get(`/v1/orgs/${orgId}/jobs`)).status).toBe(401);
      // Ni como sesión de entrevista (hm_cs).
      const asInterview = new HttpClient(t.baseUrl);
      asInterview.cookies.set(CANDIDATE_SESSION_COOKIE, { value: access, attributes: [] });
      expect((await asInterview.get('/v1/candidate/interview')).status).toBe(401);
      // El refresh del candidato no sirve en el refresh de empresa.
      const refresh = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.refresh)?.value ?? '';
      const orgRefresh = new HttpClient(t.baseUrl);
      orgRefresh.cookies.set(AUTH_COOKIES.refresh, { value: refresh, attributes: [] });
      expect((await orgRefresh.post('/v1/auth/refresh')).status).toBe(401);
    });

    it('an org session never authorizes candidate-account endpoints', async () => {
      expect((await owner.client.get('/v1/candidate-account/profile')).status).toBe(401);
      expect((await owner.client.get('/v1/candidate-auth/me')).status).toBe(401);
      const orgAccess = owner.client.cookies.get(AUTH_COOKIES.access)?.value ?? '';
      const forged = new HttpClient(t.baseUrl);
      forged.cookies.set(CANDIDATE_ACCOUNT_COOKIES.access, { value: orgAccess, attributes: [] });
      expect((await forged.get('/v1/candidate-account/profile')).status).toBe(401);
      expect(
        (await forged.post(`/v1/careers/${slug}/jobs/${job.id}/applications/account`, {})).status,
      ).toBe(401);
      const orgRefresh = owner.client.cookies.get(AUTH_COOKIES.refresh)?.value ?? '';
      const refresh = new HttpClient(t.baseUrl);
      refresh.cookies.set(CANDIDATE_ACCOUNT_COOKIES.refresh, { value: orgRefresh, attributes: [] });
      expect((await refresh.post('/v1/candidate-auth/refresh')).status).toBe(401);
      // La sesión de entrevista (otra audiencia) tampoco.
      const interviewToken = await t.app
        .get(TokenService)
        .signCandidate(
          { interviewId: randomUUID(), orgId, linkHashPrefix: '0123456789abcdef' },
          new Date(Date.now() + 60_000),
        );
      const asAccount = new HttpClient(t.baseUrl);
      asAccount.cookies.set(CANDIDATE_ACCOUNT_COOKIES.access, {
        value: interviewToken,
        attributes: [],
      });
      expect((await asAccount.get('/v1/candidate-account/profile')).status).toBe(401);
    });

    it('an interview hm_cs session and a candidate account session coexist', async () => {
      expect(Object.values(CANDIDATE_ACCOUNT_COOKIES)).not.toContain(CANDIDATE_SESSION_COOKIE);
      const interviewJob = await createJob(owner.client, orgId, { title: 'Coexist Job' });
      const candidate = await createCandidate(owner.client, orgId, { name: 'Coexist Person' });
      const interview = await createInterview(owner.client, orgId, interviewJob.id, candidate.id);
      const client = new HttpClient(t.baseUrl);
      // Primero la sesión de entrevista y luego la cuenta, en el mismo navegador.
      expect(
        (
          await client.post('/v1/candidate/sessions', {
            token: tokenFromLink(interview.devOnlyMagicLink),
          })
        ).status,
      ).toBe(200);
      const email = uniqueEmail('coexist');
      await requestLink(client, email);
      expect(
        (
          await client.post('/v1/candidate-auth/magic-link/verify', {
            token: magicToken(t.email.lastTo(email)?.text),
          })
        ).status,
      ).toBe(200);
      expect(client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(true);
      expect(client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.hint)?.value).toBe('1');
      expect((await client.get('/v1/candidate/interview')).status).toBe(200);
      expect((await client.get('/v1/candidate-account/profile')).status).toBe(200);
    });

    it('both cookies at once: each realm only reads its own', async () => {
      const { client } = await signIn();
      for (const [name, cookie] of owner.client.cookies) client.cookies.set(name, cookie);
      const me = await client.get('/v1/auth/me');
      expect(me.status).toBe(200);
      const profile = await client.get('/v1/candidate-account/profile');
      expect(profile.status).toBe(200);
      const parsed = candidateAccountProfileSchema.parse(await profile.json());
      expect(parsed.email).not.toBe(owner.email);
    });
  });

  describe('profile and CV', () => {
    it('reads and updates the profile with whitelist validation', async () => {
      const { client, email } = await signIn();
      const initial = candidateAccountProfileSchema.parse(
        await (await client.get('/v1/candidate-account/profile')).json(),
      );
      expect(initial).toMatchObject({ email, cvs: {}, cv: null, signInMethods: ['email'] });

      const res = await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      expect(res.status).toBe(200);
      expect(candidateAccountProfileSchema.parse(await res.json())).toMatchObject({
        name: 'Ana Aspirante',
        phone: '+503 7000 0000',
        links: ['https://github.com/ana'],
      });

      for (const bad of [
        { ...PROFILE_INPUT, links: ['javascript:alert(1)'] },
        {
          ...PROFILE_INPUT,
          links: ['https://a.dev', 'https://b.dev', 'https://c.dev', 'https://d.dev'],
        },
        { ...PROFILE_INPUT, phone: 'call me maybe' },
        { ...PROFILE_INPUT, name: 'A' },
        { ...PROFILE_INPUT, languages: ['English', 'english'] },
        { ...PROFILE_INPUT, email: 'other@example.test' },
        { ...PROFILE_INPUT, id: randomUUID() },
      ]) {
        expect((await client.put('/v1/candidate-account/profile', bad)).status).toBe(400);
      }
      // Vaciar un opcional lo deja en null.
      const cleared = await client.put('/v1/candidate-account/profile', {
        ...PROFILE_INPUT,
        phone: '',
        location: '  ',
      });
      expect(candidateAccountProfileSchema.parse(await cleared.json())).toMatchObject({
        phone: null,
        location: null,
      });
    });

    it('validates the CV like the public form and replaces the old object', async () => {
      const { client } = await signIn();
      expect((await uploadCv(client, new TextEncoder().encode('not a pdf'))).status).toBe(415);
      expect(
        (
          await client.upload(
            '/v1/candidate-account/cv/es',
            cvForm({}, { bytes: tinyPdf(), type: 'text/plain' }),
          )
        ).status,
      ).toBe(415);
      const big = new Uint8Array(CV_MAX_BYTES + 10);
      big.set(tinyPdf());
      expect((await uploadCv(client, big)).status).toBe(413);

      const before = new Set(storage().objects.keys());
      const first = await uploadCv(client);
      expect(first.status).toBe(200);
      expect(candidateAccountProfileSchema.parse(await first.json()).cvs.es).toBeDefined();
      const firstKey = [...storage().objects.keys()].find((k) => !before.has(k)) ?? '';
      expect(firstKey).toMatch(/^candidate-accounts\/[0-9a-f-]{36}\/es-[0-9a-f-]{36}\.pdf$/);
      await uploadCv(client, tinyPdf('second'));
      expect(storage().objects.has(firstKey)).toBe(false);

      const url = await client.get('/v1/candidate-account/cv/es/url');
      expect(url.status).toBe(200);
      expect(((await url.json()) as { url: string }).url).toContain('X-Amz-Expires=300');
    });

    it('keeps one CV per language: upload, replace, view and delete each one', async () => {
      const { client, email } = await signIn();
      const me = async () =>
        candidateSessionSchema.parse(await (await client.get('/v1/candidate-auth/me')).json())
          .account;
      expect(await me()).toMatchObject({ hasCv: false, cvLanguages: [] });
      expect((await client.get('/v1/candidate-account/cv/en/url')).status).toBe(404);
      expect((await client.delete('/v1/candidate-account/cv/en')).status).toBe(404);

      const es = await uploadCv(client, tinyPdf('cv es'), 'es');
      expect(es.status).toBe(200);
      const en = await uploadCv(client, tinyPdf('cv en'), 'en');
      const profile = candidateAccountProfileSchema.parse(await en.json());
      expect(Object.keys(profile.cvs).sort()).toEqual(['en', 'es']);
      expect(profile.cvs.en?.sizeBytes).toBe(tinyPdf('cv en').byteLength);
      expect(await me()).toMatchObject({ hasCv: true, cvLanguages: ['es', 'en'] });
      const first = await cvKeys(email);
      expect(first.en).toMatch(/\/en-[0-9a-f-]{36}\.pdf$/);
      expect(first.es).toMatch(/\/es-[0-9a-f-]{36}\.pdf$/);
      // La llave nunca sale del servidor.
      expect(JSON.stringify(profile)).not.toContain('candidate-accounts/');

      // Reemplazar el inglés no toca el español.
      await uploadCv(client, tinyPdf('cv en v2'), 'en');
      const second = await cvKeys(email);
      expect(second.es).toBe(first.es);
      expect(second.en).not.toBe(first.en);
      expect(storage().objects.has(first.en ?? '')).toBe(false);
      expect(storage().objects.has(first.es ?? '')).toBe(true);
      const enUrl = (await (await client.get('/v1/candidate-account/cv/en/url')).json()) as {
        url: string;
      };
      expect(decodeURIComponent(enUrl.url)).toContain(second.en ?? 'x');

      // Borrar el español: fuera de R2 y de la base; el inglés sigue.
      const removed = await client.delete('/v1/candidate-account/cv/es');
      expect(removed.status).toBe(200);
      expect(candidateAccountProfileSchema.parse(await removed.json()).cvs).toEqual({
        en: expect.objectContaining({ sizeBytes: tinyPdf('cv en v2').byteLength }) as unknown,
      });
      expect(storage().objects.has(second.es ?? '')).toBe(false);
      expect(await cvKeys(email)).toEqual({ en: second.en });
      expect((await client.delete('/v1/candidate-account/cv/es')).status).toBe(404);
      expect((await client.get('/v1/candidate-account/cv/es/url')).status).toBe(404);
      expect(await me()).toMatchObject({ hasCv: true, cvLanguages: ['en'] });
    });

    it('whitelists the CV language of every route', async () => {
      const { client } = await signIn();
      const before = storage().objects.size;
      for (const language of ['fr', 'EN', 'es-ES', 'en%00', 'es%2Fx']) {
        expect((await uploadCv(client, tinyPdf(), language as 'es')).status, language).toBe(400);
        expect((await client.get(`/v1/candidate-account/cv/${language}/url`)).status).toBe(400);
        expect((await client.delete(`/v1/candidate-account/cv/${language}`)).status).toBe(400);
      }
      // ".." lo normaliza el cliente HTTP a otra ruta: nunca 2xx ni escribe nada.
      for (const traversal of ['..', '%2e%2e']) {
        const res = await uploadCv(client, tinyPdf(), traversal as 'es');
        expect(res.status).toBeGreaterThanOrEqual(400);
      }
      expect(storage().objects.size).toBe(before);
    });

    it('keeps the old single-CV routes working during a deploy (account language)', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', { ...PROFILE_INPUT, locale: 'en' });
      const res = await client.upload('/v1/candidate-account/cv', cvForm({}, { bytes: tinyPdf() }));
      expect(res.status).toBe(200);
      const profile = candidateAccountProfileSchema.parse(await res.json());
      expect(Object.keys(profile.cvs)).toEqual(['en']);
      expect(profile.cv).toEqual(profile.cvs.en);
      const url = await client.get('/v1/candidate-account/cv/url');
      expect(url.status).toBe(200);
      expect(decodeURIComponent(((await url.json()) as { url: string }).url)).toContain(
        (await cvKeys(email)).en ?? 'x',
      );
    });
  });

  describe('legacy single CV backfill (migration)', () => {
    // El relleno de la migración 20270402000000_candidate_account_cvs, tal cual está en el archivo.
    const backfill = (() => {
      const file = readFileSync(
        new URL(
          '../../prisma/migrations/20270402000000_candidate_account_cvs/migration.sql',
          import.meta.url,
        ),
        'utf8',
      );
      const match = /INSERT INTO "CandidateAccountCv"[\s\S]*?DO NOTHING;/.exec(file);
      if (match === null) throw new Error('Backfill statement not found');
      return match[0];
    })();

    it('copies the old CV into the CV of the account language and keeps working', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', { ...PROFILE_INPUT, locale: 'en' });
      const id = await accountId(email);
      const legacyKey = `candidate-accounts/${id}/${randomUUID()}.pdf`;
      await storage().put({
        key: legacyKey,
        body: tinyPdf('legacy'),
        contentType: 'application/pdf',
      });
      await sql(
        `UPDATE "CandidateAccount" SET "cvKey" = $2, "cvSizeBytes" = $3, "cvUploadedAt" = NULL
         WHERE id = $1`,
        [id, legacyKey, tinyPdf('legacy').byteLength],
      );
      // Una llave ajena (no debería existir) se salta para no romper el CHECK.
      const other = await signIn();
      const otherId = await accountId(other.email);
      await sql(`UPDATE "CandidateAccount" SET "cvKey" = $2, "cvSizeBytes" = 10 WHERE id = $1`, [
        otherId,
        `${orgId}/candidates/${randomUUID()}.pdf`,
      ]);

      await sql(backfill);
      await sql(backfill); // idempotente

      expect(await cvKeys(email)).toEqual({ en: legacyKey });
      expect(await cvKeys(other.email)).toEqual({});
      const profile = candidateAccountProfileSchema.parse(
        await (await client.get('/v1/candidate-account/profile')).json(),
      );
      expect(profile.cvs.en?.sizeBytes).toBe(tinyPdf('legacy').byteLength);
      expect(profile.cvs.es).toBeUndefined();

      // Reemplazarlo borra el objeto viejo y vacía las columnas obsoletas.
      expect((await uploadCv(client, tinyPdf('new en'), 'en')).status).toBe(200);
      expect(storage().objects.has(legacyKey)).toBe(false);
      const [legacy] = await sql<{ cvKey: string | null; cvSizeBytes: number | null }>(
        'SELECT "cvKey", "cvSizeBytes" FROM "CandidateAccount" WHERE id = $1',
        [id],
      );
      expect(legacy).toEqual({ cvKey: null, cvSizeBytes: null });
      await sql(
        `UPDATE "CandidateAccount" SET "cvKey" = NULL, "cvSizeBytes" = NULL WHERE id = $1`,
        [otherId],
      );
    });
  });

  describe('legacy single CV written by the previous API revision (deploy window / rollback)', () => {
    /** Lo que hace la versión anterior al reemplazar: escribe solo cvKey y borra el objeto previo. */
    async function oldRevisionUpload(id: string, text: string, previous?: string): Promise<string> {
      const key = `candidate-accounts/${id}/${randomUUID()}.pdf`;
      await storage().put({ key, body: tinyPdf(text), contentType: 'application/pdf' });
      await sql(
        `UPDATE "CandidateAccount" SET "cvKey" = $2, "cvSizeBytes" = $3, "cvUploadedAt" = now()
         WHERE id = $1`,
        [id, key, tinyPdf(text).byteLength],
      );
      if (previous !== undefined) await storage().delete(previous);
      return key;
    }

    it('adopts a newer legacy CV over the backfilled one and drops the stale key', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      expect((await uploadCv(client, tinyPdf('NEW-REV'), 'es')).status).toBe(200);
      const backfilled = (await cvKeys(email)).es ?? '';
      const id = await accountId(email);
      // Como tras el relleno: cvKey apunta al mismo objeto que el CV en español.
      await sql(`UPDATE "CandidateAccount" SET "cvKey" = $2, "cvSizeBytes" = 10 WHERE id = $1`, [
        id,
        backfilled,
      ]);
      const legacyKey = await oldRevisionUpload(id, 'OLD-REV', backfilled);

      const profile = candidateAccountProfileSchema.parse(
        await (await client.get('/v1/candidate-account/profile')).json(),
      );
      expect(profile.cvs.es?.sizeBytes).toBe(tinyPdf('OLD-REV').byteLength);
      expect(await cvKeys(email)).toEqual({ es: legacyKey });
      expect((await client.get('/v1/candidate-account/cv/es/url')).status).toBe(200);
      const applied = await applyWith(client);
      expect(applied.status).toBe(201);
      expect(await orgCvText(email)).toContain('OLD-REV');
    });

    it('adopts a legacy CV into the empty slot of the account language when applying', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      const id = await accountId(email);
      const legacyKey = await oldRevisionUpload(id, 'ONLY-OLD');
      const lateJob = await createJob(owner.client, orgId, { title: 'Legacy CV Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${lateJob.id}/publish`, { published: true });
      const applied = await applyWith(client, lateJob.id);
      expect(applied.status).toBe(201);
      expect(await cvKeys(email)).toEqual({ es: legacyKey });
      expect(await orgCvText(email)).toContain('ONLY-OLD');
    });

    it('never adopts an older legacy CV or a key that is not the account own', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      const id = await accountId(email);
      expect((await uploadCv(client, tinyPdf('CURRENT'), 'es')).status).toBe(200);
      await sql(
        `UPDATE "CandidateAccount" SET "cvKey" = $2, "cvSizeBytes" = 10,
         "cvUploadedAt" = now() - interval '1 day' WHERE id = $1`,
        [id, `candidate-accounts/${id}/${randomUUID()}.pdf`],
      );
      const current = await cvKeys(email);
      await client.get('/v1/candidate-account/profile');
      expect(await cvKeys(email)).toEqual(current);

      await sql(
        `UPDATE "CandidateAccount" SET "cvKey" = $2, "cvUploadedAt" = now() WHERE id = $1`,
        [id, `${orgId}/candidates/${randomUUID()}.pdf`],
      );
      await client.get('/v1/candidate-account/profile');
      expect(await cvKeys(email)).toEqual(current);
      await sql(
        `UPDATE "CandidateAccount" SET "cvKey" = NULL, "cvSizeBytes" = NULL, "cvUploadedAt" = NULL
         WHERE id = $1`,
        [id],
      );
    });
  });

  describe('concurrent CV uploads', () => {
    it('leave exactly one CV object for the account', async () => {
      const { client, email } = await signIn();
      await uploadCv(client);
      const [account] = await sql<{ id: string }>(
        'SELECT id FROM "CandidateAccount" WHERE email = $1',
        [email],
      );
      const prefix = `candidate-accounts/${account?.id ?? 'x'}/`;
      const statuses = await Promise.all(
        [0, 1, 2].map(
          async (i) =>
            (await uploadCv(cloneClient(client, t.baseUrl), tinyPdf(`race ${String(i)}`))).status,
        ),
      );
      expect(statuses.every((status) => status === 200 || status === 409)).toBe(true);
      const keys = [...storage().objects.keys()].filter((key) => key.startsWith(prefix));
      expect(keys).toEqual([(await cvKeys(email)).es]);
    });

    it('first uploads of the same language at once also leave a single CV', async () => {
      const { client, email } = await signIn();
      const prefix = `candidate-accounts/${await accountId(email)}/`;
      const statuses = await Promise.all(
        [0, 1, 2].map(
          async (i) =>
            (await uploadCv(cloneClient(client, t.baseUrl), tinyPdf(`first ${String(i)}`), 'en'))
              .status,
        ),
      );
      expect(statuses.every((status) => status === 200 || status === 409)).toBe(true);
      const keys = await cvKeys(email);
      expect(Object.keys(keys)).toEqual(['en']);
      expect([...storage().objects.keys()].filter((key) => key.startsWith(prefix))).toEqual([
        keys.en,
      ]);
    });
  });

  describe('import from CV (AI)', () => {
    it('proposes sanitized fields, saves nothing and records AiCall with the prompt version', async () => {
      const { client, email } = await signIn();
      t.ai.respond('candidate_profile_import', () => EXTRACTION);
      const res = await client.upload(
        '/v1/candidate-account/import',
        cvForm({}, { bytes: tinyPdf() }),
      );
      expect(res.status).toBe(200);
      const proposal = candidateProfileProposalSchema.parse(await res.json());
      expect(proposal).toEqual({
        name: 'Ana Aspirante',
        headline: 'Backend developer',
        summary: 'Builds APIs with TypeScript and PostgreSQL.',
        location: 'San Salvador, El Salvador',
        phone: '+503 7000 0000',
        links: ['https://github.com/ana', 'https://ana.dev'],
        languages: ['Español (nativo)', 'English (C1)'],
        documentLanguage: 'es',
        promptRef: 'test-candidate-account-profile@1',
      });
      expect(t.ai.calls.at(-1)).toEqual({ task: 'candidate_profile_import', organizationId: null });
      // Nada se guarda: ni el perfil ni el PDF.
      const profile = candidateAccountProfileSchema.parse(
        await (await client.get('/v1/candidate-account/profile')).json(),
      );
      expect(profile.headline).toBeNull();
      expect(profile.cvs).toEqual({});
      const calls = await sql<{
        organizationId: string | null;
        promptRef: string;
        correlationId: string;
      }>(
        `SELECT "organizationId", "promptRef", "correlationId" FROM "AiCall"
         WHERE "correlationId" = 'candidate-account:' || (SELECT id::text FROM "CandidateAccount" WHERE email = $1)`,
        [email],
      );
      expect(calls).toHaveLength(1);
      expect(calls[0]?.organizationId).toBeNull();
      expect(calls[0]?.promptRef).toBe('test-candidate-account-profile@1');
      expect(calls[0]?.correlationId).toMatch(/^candidate-account:[0-9a-f-]{36}$/);
    });

    it('passes the PDF hyperlinks (never fetched) to the AI so linked text yields links', async () => {
      const { client } = await signIn();
      const pdf = await pdfWithLinks([
        [
          { uri: 'https://www.linkedin.com/in/ana-aspirante', contents: 'LinkedIn' },
          { uri: 'https://github.com/ana' },
          { uri: 'javascript:alert(1)' },
          { uri: 'mailto:ana@example.test' },
          { uri: 'https://github.com/ana' },
        ],
      ]);
      let seen = '';
      t.ai.respond('candidate_profile_import', (request) => {
        seen = request.user;
        // El modelo toma los links de la lista de hipervínculos (el texto visible no los trae).
        return {
          ...EXTRACTION,
          links: ['https://www.linkedin.com/in/ana-aspirante', 'https://github.com/ana'],
          documentLanguage: 'en',
        };
      });
      const res = await client.upload('/v1/candidate-account/import', cvForm({}, { bytes: pdf }));
      expect(res.status).toBe(200);
      expect(seen.split('\n')).toEqual([
        'https://www.linkedin.com/in/ana-aspirante LinkedIn',
        'https://github.com/ana',
      ]);
      const proposal = candidateProfileProposalSchema.parse(await res.json());
      // Orden fijo: primero GitHub y luego LinkedIn, como las casillas del perfil.
      expect(proposal.links).toEqual([
        'https://github.com/ana',
        'https://www.linkedin.com/in/ana-aspirante',
      ]);
      expect(proposal.documentLanguage).toBe('en');
    });

    it('a PDF whose links cannot be read still imports (no links passed)', async () => {
      const { client } = await signIn();
      let seen: string | null = null;
      t.ai.respond('candidate_profile_import', (request) => {
        seen = request.user;
        return EXTRACTION;
      });
      const res = await client.upload(
        '/v1/candidate-account/import',
        cvForm({}, { bytes: tinyPdf('malformed for pdf-lib') }),
      );
      expect(res.status).toBe(200);
      expect(seen).toBe('');
    });

    it('rejects an AI document language outside the whitelist (controlled 503)', async () => {
      const { client } = await signIn();
      t.ai.respond('candidate_profile_import', () => ({ ...EXTRACTION, documentLanguage: 'fr' }));
      const res = await client.upload(
        '/v1/candidate-account/import',
        cvForm({}, { bytes: tinyPdf() }),
      );
      expect(res.status).toBe(503);
    });

    it('enforces the per-account daily cap (failed attempts count too)', async () => {
      const { client, email } = await signIn();
      // Filas de AiCall de la cuenta (p. ej. reintentos internos de una sola importación) NO gastan
      // el cupo por persona: se cuentan solicitudes reservadas, no intentos.
      await sql(
        `INSERT INTO "AiCall" (id, "organizationId", task, provider, model, "promptRef", "inputTokens",
           "outputTokens", "costUsd", "latencyMs", success, "correlationId")
         SELECT gen_random_uuid(), NULL, 'candidate_profile_import', 'fake', 'm', 'retry@1', 1, 1, 0, 1,
           false, 'candidate-account:' || (SELECT id::text FROM "CandidateAccount" WHERE email = $1)
         FROM generate_series(1, 5)`,
        [email],
      );
      // Salida inválida: 503 controlado, y cuenta.
      t.ai.respond('candidate_profile_import', () => ({ nope: true }));
      const form = () => cvForm({}, { bytes: tinyPdf() });
      expect((await client.upload('/v1/candidate-account/import', form())).status).toBe(503);
      t.ai.respond('candidate_profile_import', () => EXTRACTION);
      expect((await client.upload('/v1/candidate-account/import', form())).status).toBe(200);
      expect((await client.upload('/v1/candidate-account/import', form())).status).toBe(200);
      const capped = await client.upload('/v1/candidate-account/import', form());
      expect(capped.status).toBe(429);
      expect(t.ai.calls).toHaveLength(3);
      await sql(`DELETE FROM "AiCall" WHERE "promptRef" = 'retry@1'`);
    });

    it('concurrent imports cannot pass the per-person cap', async () => {
      const { client } = await signIn();
      t.ai.respond('candidate_profile_import', () => EXTRACTION);
      const statuses = await Promise.all(
        Array.from(
          { length: 6 },
          async () =>
            (
              await cloneClient(client, t.baseUrl).upload(
                '/v1/candidate-account/import',
                cvForm({}, { bytes: tinyPdf() }),
              )
            ).status,
        ),
      );
      expect(statuses.filter((status) => status === 200)).toHaveLength(3);
      expect(statuses.filter((status) => status === 429)).toHaveLength(3);
      expect(t.ai.calls).toHaveLength(3);
    });

    it('deleting the account and signing in again does not reset the daily cap', async () => {
      const email = uniqueEmail('reset-cap');
      const first = await signIn(email);
      t.ai.respond('candidate_profile_import', () => EXTRACTION);
      for (let i = 0; i < 3; i += 1) {
        expect(
          (
            await first.client.upload(
              '/v1/candidate-account/import',
              cvForm({}, { bytes: tinyPdf() }),
            )
          ).status,
        ).toBe(200);
      }
      expect(
        (await first.client.post('/v1/candidate-account/delete', { confirmEmail: email })).status,
      ).toBe(204);
      const again = await signIn(email);
      expect(
        (
          await again.client.upload(
            '/v1/candidate-account/import',
            cvForm({}, { bytes: tinyPdf() }),
          )
        ).status,
      ).toBe(429);
      expect(t.ai.calls).toHaveLength(3);
    });

    it('rejects non-PDF uploads before spending AI', async () => {
      const { client } = await signIn();
      t.ai.respond('candidate_profile_import', () => EXTRACTION);
      const res = await client.upload(
        '/v1/candidate-account/import',
        cvForm({}, { bytes: new TextEncoder().encode('hello') }),
      );
      expect(res.status).toBe(415);
      expect(t.ai.calls).toHaveLength(0);
    });

    it('requires a candidate session', async () => {
      const res = await owner.client.upload(
        '/v1/candidate-account/import',
        cvForm({}, { bytes: tinyPdf() }),
      );
      expect(res.status).toBe(401);
      expect(t.ai.calls).toHaveLength(0);
    });
  });

  describe('one-click apply and my applications', () => {
    it('creates the application in the org exactly like the guest flow, with a copied CV', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      expect((await applyWith(client)).status).toBe(400); // sin CV
      await uploadCv(client);
      const accountKey = (await cvKeys(email)).es;

      expect((await applyWith(client, job.id, { turnstileToken: 'bad' })).status).toBe(400);
      expect((await applyWith(client, job.id, { consentVersion: 'old' })).status).toBe(400);
      const res = await applyWith(client);
      expect(res.status).toBe(201);
      const applied = candidateAccountAppliedSchema.parse(await res.json());
      expect(applied.cvLanguage).toBe('es');
      expect(applied.application).toMatchObject({
        status: 'SUBMITTED',
        jobTitle: 'Account Backend',
        organizationName: 'Accounts Org',
        organizationSlug: slug,
      });
      await t.queue.drain();

      // La empresa la ve en su bandeja (confirmada: el correo ya estaba verificado).
      const inbox = (await (
        await owner.client.get(`/v1/orgs/${orgId}/applications?jobId=${job.id}`)
      ).json()) as { items: Application[] };
      const inOrg = inbox.items.find((a) => a.email === email);
      expect(inOrg).toMatchObject({
        status: 'NEW',
        name: 'Ana Aspirante',
        links: ['https://github.com/ana'],
        motivation: 'Quiero construir APIs.',
      });
      // Candidato en el tenant con SU copia del CV (otra llave, dentro de la empresa).
      const cand = await sql<{ cvKey: string; source: string }>(
        'SELECT "cvKey", source FROM "Candidate" WHERE "organizationId" = $1 AND email = $2',
        [orgId, email],
      );
      expect(cand[0]?.source).toBe('APPLICATION');
      expect(cand[0]?.cvKey.startsWith(`${orgId}/`)).toBe(true);
      expect(cand[0]?.cvKey).not.toBe(accountKey);
      expect(storage().objects.has(accountKey ?? '')).toBe(true);
      expect(storage().objects.has(cand[0]?.cvKey ?? '')).toBe(true);
      // Acuse con el link de borrado de esa empresa.
      expect(t.email.lastTo(email)?.text).toMatch(/\/careers\/delete#[A-Za-z0-9_-]{43}/);

      // Mis aplicaciones: solo el avance.
      const list = await client.get('/v1/candidate-account/applications');
      const body = candidateApplicationListSchema.parse(await list.json());
      expect(body.items.map((i) => i.status)).toEqual(['SUBMITTED']);
      const raw = JSON.stringify(body);
      for (const internal of ['motivation', 'profile', 'fit', 'decision', 'reason', 'score']) {
        expect(raw).not.toContain(internal);
      }
      const id = inOrg?.id ?? '';
      await owner.client.post(`/v1/orgs/${orgId}/applications/${id}/review`);
      const reviewed = candidateApplicationListSchema.parse(
        await (await client.get('/v1/candidate-account/applications')).json(),
      );
      expect(reviewed.items[0]?.status).toBe('IN_REVIEW');
      await owner.client.post(`/v1/orgs/${orgId}/applications/${id}/reject`);
      const rejected = candidateApplicationListSchema.parse(
        await (await client.get('/v1/candidate-account/applications')).json(),
      );
      expect(rejected.items[0]?.status).toBe('NOT_SELECTED');

      // Aplicar otra vez a la misma vacante: 409.
      expect((await applyWith(client)).status).toBe(409);
    });

    it('sends the CV of the job language, falls back to the other and honours an explicit pick', async () => {
      const enJob = await createJob(owner.client, orgId, { title: 'English Job', language: 'en' });
      const esJob = await createJob(owner.client, orgId, { title: 'Spanish Job', language: 'es' });
      const pickJob = await createJob(owner.client, orgId, { title: 'Pick Job', language: 'en' });
      for (const j of [enJob, esJob, pickJob]) {
        await owner.client.post(`/v1/orgs/${orgId}/jobs/${j.id}/publish`, { published: true });
      }

      // Ambos CV: va el del idioma de la vacante.
      const both = await signIn();
      await both.client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(both.client, tinyPdf('ES-CV'), 'es');
      await uploadCv(both.client, tinyPdf('EN-CV'), 'en');
      const enApplied = await applyWith(both.client, enJob.id);
      expect(enApplied.status).toBe(201);
      expect(candidateAccountAppliedSchema.parse(await enApplied.json()).cvLanguage).toBe('en');
      expect(await orgCvText(both.email)).toContain('EN-CV');
      // Las llaves de la cuenta siguen intactas (se copió, no se movió).
      const keys = await cvKeys(both.email);
      expect(storage().objects.has(keys.es ?? '')).toBe(true);
      expect(storage().objects.has(keys.en ?? '')).toBe(true);

      // Elegir el otro a mano.
      const pick = await signIn();
      await pick.client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(pick.client, tinyPdf('ES-CV'), 'es');
      await uploadCv(pick.client, tinyPdf('EN-CV'), 'en');
      const picked = await applyWith(pick.client, pickJob.id, { cvLanguage: 'es' });
      expect(picked.status).toBe(201);
      expect(candidateAccountAppliedSchema.parse(await picked.json()).cvLanguage).toBe('es');
      expect(await orgCvText(pick.email)).toContain('ES-CV');

      // Solo el CV en inglés para una vacante en español: cae en el inglés.
      const onlyEn = await signIn();
      await onlyEn.client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(onlyEn.client, tinyPdf('ONLY-EN'), 'en');
      // Pedir uno que no existe: 400 (nunca cae en el otro en silencio) y nada se crea.
      const missing = await applyWith(onlyEn.client, esJob.id, { cvLanguage: 'es' });
      expect(missing.status).toBe(400);
      expect(
        await sql('SELECT 1 FROM "Application" WHERE "organizationId" = $1 AND email = $2', [
          orgId,
          onlyEn.email,
        ]),
      ).toHaveLength(0);
      const fallback = await applyWith(onlyEn.client, esJob.id);
      expect(fallback.status).toBe(201);
      expect(candidateAccountAppliedSchema.parse(await fallback.json()).cvLanguage).toBe('en');
      expect(await orgCvText(onlyEn.email)).toContain('ONLY-EN');
    });

    it('rejects a CV language outside the whitelist and still requires a CV', async () => {
      const wlJob = await createJob(owner.client, orgId, { title: 'Whitelist Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${wlJob.id}/publish`, { published: true });
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      const noCv = await applyWith(client, wlJob.id, { cvLanguage: 'en' });
      expect(noCv.status).toBe(400);
      expect(((await noCv.json()) as { message: string }).message).toMatch(/CV is required/);
      await uploadCv(client);
      for (const cvLanguage of ['fr', 'EN', '', 'es,en', 1, null, ['es']]) {
        expect((await applyWith(client, wlJob.id, { cvLanguage })).status).toBe(400);
      }
      expect(
        await sql('SELECT 1 FROM "Application" WHERE "organizationId" = $1 AND email = $2', [
          orgId,
          email,
        ]),
      ).toHaveLength(0);
    });

    it('two concurrent one-click applies: one 201, one 409 and a single org CV', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(client);
      const raceJob = await createJob(owner.client, orgId, { title: 'Race Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${raceJob.id}/publish`, { published: true });
      const orgKeys = () =>
        [...storage().objects.keys()].filter((key) => key.startsWith(`${orgId}/applications/`));
      const before = new Set(orgKeys());
      const statuses = await Promise.all(
        [0, 1].map(
          async () => (await applyWith(cloneClient(client, t.baseUrl), raceJob.id)).status,
        ),
      );
      expect(statuses.sort()).toEqual([201, 409]);
      await t.queue.drain();
      const added = orgKeys().filter((key) => !before.has(key));
      expect(added).toHaveLength(1);
      const apps = await sql<{ cvKey: string }>(
        `SELECT "cvKey" FROM "Application" WHERE "organizationId" = $1 AND "jobId" = $2 AND email = $3`,
        [orgId, raceJob.id, email],
      );
      expect(apps).toHaveLength(1);
    });

    it('pages my applications by cursor, only my own, and validates the query', async () => {
      const { client } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(client);
      const applied: string[] = [];
      for (let i = 0; i < 3; i++) {
        const role = await createJob(owner.client, orgId, { title: `Paged ${String(i)}` });
        await owner.client.post(`/v1/orgs/${orgId}/jobs/${role.id}/publish`, { published: true });
        expect((await applyWith(client, role.id)).status).toBe(201);
        applied.push(role.id);
      }
      const titles: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res: Response = await client.get(
          `/v1/candidate-account/applications?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        expect(res.status).toBe(200);
        const page = candidateApplicationListSchema.parse(await res.json());
        expect(page.items.length).toBeLessThanOrEqual(1);
        titles.push(...page.items.map((a) => a.jobTitle));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== null && pages < 10);
      expect(titles).toEqual(['Paged 2', 'Paged 1', 'Paged 0']);

      // Otra cuenta con el cursor de esta: solo ve lo suyo (nada).
      const first = candidateApplicationListSchema.parse(
        await (await client.get('/v1/candidate-account/applications?limit=1')).json(),
      );
      const stranger = await signIn();
      const theirs = candidateApplicationListSchema.parse(
        await (
          await stranger.client.get(
            `/v1/candidate-account/applications?cursor=${first.nextCursor ?? ''}`,
          )
        ).json(),
      );
      expect(theirs).toEqual({ items: [], nextCursor: null });

      for (const bad of ['limit=0', 'limit=101', 'cursor=nope!', 'jobId=x', 'limit=1&limit=2']) {
        expect((await client.get(`/v1/candidate-account/applications?${bad}`)).status, bad).toBe(
          400,
        );
      }
      expect(
        (await new HttpClient(t.baseUrl).get('/v1/candidate-account/applications')).status,
      ).toBe(401);
    });

    it('does not link a job that is no longer public', async () => {
      const { client } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(client);
      const gone = await createJob(owner.client, orgId, { title: 'Gone Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${gone.id}/publish`, { published: true });
      expect((await applyWith(client, gone.id)).status).toBe(201);
      const listed = async () =>
        candidateApplicationListSchema.parse(
          await (await client.get('/v1/candidate-account/applications')).json(),
        ).items[0];
      expect((await listed())?.organizationSlug).toBe(slug);
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${gone.id}/publish`, { published: false });
      expect(await listed()).toMatchObject({ organizationSlug: null, jobTitle: 'Gone Job' });
    });

    it('resends the interview link to the verified email of an invited application', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(client);
      const inviteJob = await createJob(owner.client, orgId, { title: 'Invite Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${inviteJob.id}/publish`, {
        published: true,
      });
      const applied = candidateAccountAppliedSchema.parse(
        await (await applyWith(client, inviteJob.id)).json(),
      );
      await t.queue.drain();
      const resendPath = `/v1/candidate-account/applications/${applied.application.id}/resend-invitation`;
      // Sin entrevista todavía: 409.
      expect((await client.post(resendPath)).status).toBe(409);
      const invited = (await (
        await owner.client.post(`/v1/orgs/${orgId}/applications/${applied.application.id}/invite`)
      ).json()) as ApplicationInvited;
      const original = tokenFromLink(invited.interview.devOnlyMagicLink);

      // Otra cuenta no puede pedirlo (mismo 404 que si no existiera).
      const stranger = await signIn();
      expect((await stranger.client.post(resendPath)).status).toBe(404);

      const res = await client.post(resendPath);
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ status: 'sent' });
      const mail = t.email.lastTo(email);
      const fresh = /\/i\/([A-Za-z0-9_-]+)/.exec(mail?.text ?? '')?.[1];
      expect(fresh).toBeDefined();
      expect(fresh).not.toBe(original);
      // El link anterior deja de servir; el nuevo abre la entrevista.
      expect(
        (await new HttpClient(t.baseUrl).post('/v1/candidate/sessions', { token: original }))
          .status,
      ).not.toBe(200);
      expect(
        (await new HttpClient(t.baseUrl).post('/v1/candidate/sessions', { token: fresh })).status,
      ).toBe(200);
      const audits = await sql<{ after: { via?: string } }>(
        `SELECT after FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'interview.link_resent'
         AND "targetId" = $2`,
        [orgId, invited.interview.id],
      );
      expect(audits.at(-1)?.after.via).toBe('candidate_account');
    });

    it('metrics: an account apply counts one submission and one confirmation, also when it replaces a pending guest apply', async () => {
      const funnel = async (jobId: string) => {
        const res = await owner.client.get(`/v1/orgs/${orgId}/careers/metrics?days=7`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as CareersMetrics;
        const row = body.jobs.find((r) => r.jobId === jobId);
        return { submissions: row?.submissions ?? 0, confirmations: row?.confirmations ?? 0 };
      };
      const metricsJob = await createJob(owner.client, orgId, { title: 'Metrics Account Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${metricsJob.id}/publish`, {
        published: true,
      });

      // Cuenta sola: +1 envío, +1 confirmación.
      const plain = await signIn();
      await plain.client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(plain.client);
      expect((await applyWith(plain.client, metricsJob.id)).status).toBe(201);
      expect(await funnel(metricsJob.id)).toEqual({ submissions: 1, confirmations: 1 });

      // Invitado sin confirmar y luego la cuenta con el mismo correo: un solo envío más.
      const replacing = await signIn();
      await replacing.client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(replacing.client);
      const guest = await new HttpClient(t.baseUrl).upload(
        `/v1/careers/${slug}/jobs/${metricsJob.id}/applications`,
        cvForm({
          name: 'Guest First',
          email: replacing.email,
          consent: 'true',
          consentVersion: CAREERS_CONSENT_VERSION,
          turnstileToken: 'valid-token',
          locale: 'es',
        }),
      );
      expect(guest.status).toBe(202);
      expect(await funnel(metricsJob.id)).toEqual({ submissions: 2, confirmations: 1 });
      expect((await applyWith(replacing.client, metricsJob.id)).status).toBe(201);
      expect(await funnel(metricsJob.id)).toEqual({ submissions: 2, confirmations: 2 });
      await t.queue.drain();
    });

    it('a guest apply keeps working unchanged next to account applies', async () => {
      const email = uniqueEmail('guest');
      const form = cvForm({
        name: 'Guest Person',
        email,
        consent: 'true',
        consentVersion: CAREERS_CONSENT_VERSION,
        turnstileToken: 'valid-token',
        locale: 'es',
      });
      const res = await new HttpClient(t.baseUrl).upload(
        `/v1/careers/${slug}/jobs/${job.id}/applications`,
        form,
      );
      expect(res.status).toBe(202);
      expect(t.email.lastTo(email)?.text).toContain('/careers/confirm#');
    });
  });

  describe('guest applications link to the account', () => {
    /** Aplica como invitado (formulario público) y, si se pide, confirma con el link del correo. */
    async function guestApply(
      email: string,
      options: { jobId?: string; orgSlug?: string; confirm?: boolean } = {},
    ): Promise<string> {
      const jobId = options.jobId ?? job.id;
      const anon = new HttpClient(t.baseUrl);
      const res = await anon.upload(
        `/v1/careers/${options.orgSlug ?? slug}/jobs/${jobId}/applications`,
        cvForm({
          name: 'Guest Person',
          email,
          consent: 'true',
          consentVersion: CAREERS_CONSENT_VERSION,
          turnstileToken: 'valid-token',
          locale: 'es',
        }),
      );
      expect(res.status).toBe(202);
      if (options.confirm !== false) {
        const token = /\/careers\/confirm#([A-Za-z0-9_-]+)/.exec(
          t.email.lastTo(email)?.text ?? '',
        )?.[1];
        expect(token).toBeDefined();
        const confirmed = await anon.post('/v1/careers/applications/confirm', { token });
        expect(confirmed.status).toBe(200);
        await t.queue.drain();
      }
      const rows = await sql<{ id: string }>(
        'SELECT id FROM "Application" WHERE "jobId" = $1 AND email = $2',
        [jobId, email],
      );
      const id = rows[0]?.id;
      if (id === undefined) throw new Error('guest application not stored');
      return id;
    }

    async function publishedJob(client: HttpClient, org: string, title: string): Promise<Job> {
      const created = await createJob(client, org, { title });
      expect(
        (await client.post(`/v1/orgs/${org}/jobs/${created.id}/publish`, { published: true }))
          .status,
      ).toBe(200);
      return created;
    }

    async function accountOf(email: string): Promise<string> {
      const rows = await sql<{ id: string }>('SELECT id FROM "CandidateAccount" WHERE email = $1', [
        email,
      ]);
      const id = rows[0]?.id;
      if (id === undefined) throw new Error('no account');
      return id;
    }

    async function linkedAccount(applicationId: string): Promise<string | null> {
      const rows = await sql<{ candidateAccountId: string | null }>(
        'SELECT "candidateAccountId" FROM "Application" WHERE id = $1',
        [applicationId],
      );
      return rows[0]?.candidateAccountId ?? null;
    }

    async function myApplications(client: HttpClient) {
      return candidateApplicationListSchema.parse(
        await (await client.get('/v1/candidate-account/applications')).json(),
      ).items;
    }

    it('links confirmed guest applications of the same verified email across companies', async () => {
      const second = await registerOrg(t.baseUrl, 'Second Guest Org');
      const secondOrg = second.session.organization.id;
      const secondSlug = (
        (await (await second.client.get(`/v1/orgs/${secondOrg}/careers`)).json()) as CareersSettings
      ).slug;
      const secondJob = await publishedJob(second.client, secondOrg, 'Second Org Role');
      const pendingJob = await publishedJob(owner.client, orgId, 'Pending Guest Role');

      const email = uniqueEmail('guest-link');
      const first = await guestApply(email);
      const other = await guestApply(email, { jobId: secondJob.id, orgSlug: secondSlug });
      const pending = await guestApply(email, { jobId: pendingJob.id, confirm: false });
      const strangerApp = await guestApply(uniqueEmail('guest-other'));
      // Mayúsculas y espacios guardados por otra vía no impiden el vínculo (correo normalizado).
      await sql('UPDATE "Application" SET email = $1 WHERE id = $2', [
        `  ${email.toUpperCase()} `,
        other,
      ]);

      const { client } = await signIn(email);
      const accountId = await accountOf(email);
      expect(await linkedAccount(first)).toBe(accountId);
      expect(await linkedAccount(other)).toBe(accountId);
      // Sin confirmar o de otro correo: nunca.
      expect(await linkedAccount(pending)).toBeNull();
      expect(await linkedAccount(strangerApp)).toBeNull();

      const items = await myApplications(client);
      expect(items.map((i) => i.id).sort()).toEqual([first, other].sort());
      expect(items.find((i) => i.id === other)).toMatchObject({
        status: 'SUBMITTED',
        jobTitle: 'Second Org Role',
        organizationName: 'Second Guest Org',
        organizationSlug: secondSlug,
        interview: null,
      });
      expect(items.find((i) => i.id === first)).toMatchObject({
        jobTitle: 'Account Backend',
        organizationName: 'Accounts Org',
      });

      // Idempotente: entrar otra vez no duplica nada ni repite el registro de auditoría.
      await signIn(email);
      expect((await myApplications(client)).map((i) => i.id).sort()).toEqual([first, other].sort());
      const audits = await sql<{ targetId: string }>(
        `SELECT "targetId" FROM "AuditLog" WHERE action = 'application.account_linked'
         AND "targetId" = ANY($1)`,
        [[first, other, pending, strangerApp]],
      );
      expect(audits.map((a) => a.targetId).sort()).toEqual([first, other].sort());
    });

    it('links a guest application confirmed after the account already exists', async () => {
      const email = uniqueEmail('guest-later');
      const { client } = await signIn(email);
      const lateJob = await publishedJob(owner.client, orgId, 'Late Guest Role');
      const appId = await guestApply(email, { jobId: lateJob.id, confirm: false });
      // Pendiente de confirmar: todavía no aparece.
      expect(await myApplications(client)).toEqual([]);
      const token = /\/careers\/confirm#([A-Za-z0-9_-]+)/.exec(
        t.email.lastTo(email)?.text ?? '',
      )?.[1];
      const confirmed = await new HttpClient(t.baseUrl).post('/v1/careers/applications/confirm', {
        token,
      });
      expect(confirmed.status).toBe(200);
      expect(await linkedAccount(appId)).toBe(await accountOf(email));
      expect((await myApplications(client)).map((i) => i.id)).toEqual([appId]);
    });

    it('never steals an application already linked to another account', async () => {
      const email = uniqueEmail('guest-owned');
      const appId = await guestApply(email);
      const owner2 = await signIn(uniqueEmail('guest-owner'));
      const ownerId = await accountOf(owner2.email);
      await sql('UPDATE "Application" SET "candidateAccountId" = $1 WHERE id = $2', [
        ownerId,
        appId,
      ]);
      const { client } = await signIn(email);
      expect(await linkedAccount(appId)).toBe(ownerId);
      expect(await myApplications(client)).toEqual([]);
    });

    it('RLS: the link scan only reads confirmed, unlinked rows of that email and never writes', async () => {
      const email = uniqueEmail('guest-rls');
      const confirmed = await guestApply(email);
      const rlsJob = await publishedJob(owner.client, orgId, 'RLS Guest Role');
      await guestApply(email, { jobId: rlsJob.id, confirm: false });
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query(`SELECT set_config('app.candidate_link_email', $1, true)`, [email]);
        const rows = await pg.query('SELECT id FROM "Application"');
        expect(rows.rows.map((r: { id: string }) => r.id)).toEqual([confirmed]);
        // Solo lectura: escribir sigue exigiendo la empresa del contexto.
        const updated = await pg.query(
          `UPDATE "Application" SET "jobTitleSnapshot" = 'x' WHERE id = $1`,
          [confirmed],
        );
        expect(updated.rowCount).toBe(0);
        await pg.query('ROLLBACK');
      });
      // La llave del pedido de link mágico (correo aún sin verificar) no deja ver aplicaciones.
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query(`SELECT set_config('app.candidate_lookup_email', $1, true)`, [email]);
        expect((await pg.query('SELECT 1 FROM "Application"')).rowCount).toBe(0);
        await pg.query('ROLLBACK');
      });
    });
  });

  describe('interview from my applications', () => {
    /** Cuenta con CV, aplicación con su perfil e invitación de la empresa a entrevista. */
    async function invitedApplication(title: string) {
      const session = await signIn();
      await session.client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(session.client);
      const inviteJob = await createJob(owner.client, orgId, { title });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${inviteJob.id}/publish`, {
        published: true,
      });
      const applied = candidateAccountAppliedSchema.parse(
        await (await applyWith(session.client, inviteJob.id)).json(),
      );
      await t.queue.drain();
      const invited = (await (
        await owner.client.post(`/v1/orgs/${orgId}/applications/${applied.application.id}/invite`)
      ).json()) as ApplicationInvited;
      return {
        ...session,
        applicationId: applied.application.id,
        interviewId: invited.interview.id,
        magicToken: tokenFromLink(invited.interview.devOnlyMagicLink),
        path: `/v1/candidate-account/applications/${applied.application.id}/interview-session`,
      };
    }

    async function interviewState(client: HttpClient, applicationId: string) {
      const items = candidateApplicationListSchema.parse(
        await (await client.get('/v1/candidate-account/applications')).json(),
      ).items;
      return items.find((i) => i.id === applicationId)?.interview;
    }

    it('opens the interview with the same hm_cs session as the invite link, without the token', async () => {
      const inv = await invitedApplication('Direct Interview Job');
      const list = await inv.client.get('/v1/candidate-account/applications');
      const raw = await list.text();
      expect(raw).not.toContain(inv.magicToken);
      expect(raw).not.toContain('magicLink');
      expect(await interviewState(inv.client, inv.applicationId)).toBe('available');

      expect(inv.client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
      const res = await inv.client.post(inv.path);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(JSON.parse(body)).toEqual({ status: 'ready', url: '/i' });
      expect(body).not.toContain(inv.magicToken);
      const cookie = inv.client.cookies.get(CANDIDATE_SESSION_COOKIE);
      expect(cookie?.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/candidate']),
      );
      // La cookie de la cuenta sigue intacta (nombres distintos, sin colisión).
      expect(inv.client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.access)).toBe(true);
      expect(inv.client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.hint)).toBe(true);
      const view = await inv.client.get('/v1/candidate/interview');
      expect(view.status).toBe(200);
      expect(((await view.json()) as { interviewId: string }).interviewId).toBe(inv.interviewId);

      // Un reenvío del link invalida esa sesión, igual que con el link del correo.
      const resendPath = inv.path.replace('interview-session', 'resend-invitation');
      expect((await inv.client.post(resendPath)).status).toBe(202);
      expect((await inv.client.get('/v1/candidate/interview')).status).toBe(401);
      expect((await inv.client.post(inv.path)).status).toBe(200);
      expect((await inv.client.get('/v1/candidate/interview')).status).toBe(200);
    });

    it('anti-BOLA: another account cannot open someone else interview', async () => {
      const inv = await invitedApplication('Bola Interview Job');
      const stranger = await signIn();
      const res = await stranger.client.post(inv.path);
      expect(res.status).toBe(404);
      expect(stranger.client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
      // Sin sesión de cuenta, ni siquiera llega al servicio.
      expect((await new HttpClient(t.baseUrl).post(inv.path)).status).toBe(401);
      // CSRF: con la cookie de la dueña pero sin un Origin propio, rechazado antes de todo.
      const noOrigin = new HttpClient(t.baseUrl, null);
      for (const [name, cookie] of inv.client.cookies) noOrigin.cookies.set(name, cookie);
      expect((await noOrigin.post(inv.path)).status).toBe(403);
      expect(noOrigin.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
      // Ids inventados o mal formados: el mismo 404.
      expect(
        (
          await stranger.client.post(
            `/v1/candidate-account/applications/${randomUUID()}/interview-session`,
          )
        ).status,
      ).toBe(404);
      expect(
        (await stranger.client.post('/v1/candidate-account/applications/nope/interview-session'))
          .status,
      ).toBe(404);
    });

    it('requires the interview candidate to have the verified email of the account', async () => {
      const inv = await invitedApplication('Email Mismatch Job');
      await sql(
        `UPDATE "Candidate" SET email = $1
         WHERE id = (SELECT "candidateId" FROM "Interview" WHERE id = $2)`,
        [uniqueEmail('someone-else'), inv.interviewId],
      );
      expect(await interviewState(inv.client, inv.applicationId)).toBe('closed');
      expect((await inv.client.post(inv.path)).status).toBe(404);
      expect(inv.client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
    });

    it('refuses an expired link and marks the interview EXPIRED (ended, not resendable)', async () => {
      const inv = await invitedApplication('Expired Interview Job');
      await sql(
        `UPDATE "Interview" SET "linkExpiresAt" = now() - interval '1 minute' WHERE id = $1`,
        [inv.interviewId],
      );
      expect(await interviewState(inv.client, inv.applicationId)).toBe('expired');
      const res = await inv.client.post(inv.path);
      expect(res.status).toBe(409);
      expect(inv.client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
      const rows = await sql<{ status: string }>('SELECT status FROM "Interview" WHERE id = $1', [
        inv.interviewId,
      ]);
      expect(rows[0]?.status).toBe('EXPIRED');
      // Terminal: la lista ya no lo ofrece como reenviable y el reenvío lo rechaza.
      expect(await interviewState(inv.client, inv.applicationId)).toBe('ended');
      const resendPath = inv.path.replace('interview-session', 'resend-invitation');
      expect((await inv.client.post(resendPath)).status).toBe(409);
    });

    it('an expired link on an interview still open is renewed by resend', async () => {
      const inv = await invitedApplication('Renewable Interview Job');
      // Ya empezada (ronda conductual): no puede pasar a EXPIRED, el reenvío la renueva.
      await sql(
        `UPDATE "Interview" SET status = 'BEHAVIORAL', "linkExpiresAt" = now() - interval '1 minute'
         WHERE id = $1`,
        [inv.interviewId],
      );
      expect(await interviewState(inv.client, inv.applicationId)).toBe('expired');
      expect((await inv.client.post(inv.path)).status).toBe(409);
      const rows = await sql<{ status: string }>('SELECT status FROM "Interview" WHERE id = $1', [
        inv.interviewId,
      ]);
      expect(rows[0]?.status).toBe('BEHAVIORAL');
      expect(await interviewState(inv.client, inv.applicationId)).toBe('expired');

      const resendPath = inv.path.replace('interview-session', 'resend-invitation');
      expect((await inv.client.post(resendPath)).status).toBe(202);
      expect(await interviewState(inv.client, inv.applicationId)).toBe('available');
      expect((await inv.client.post(inv.path)).status).toBe(200);
      expect((await inv.client.get('/v1/candidate/interview')).status).toBe(200);
    });

    it('resend and open accept a linked application stored with mixed case and spaces', async () => {
      const inv = await invitedApplication('Mixed Case Interview Job');
      const stored = `  ${inv.email.toUpperCase()} `;
      await sql('UPDATE "Application" SET email = $1 WHERE id = $2', [stored, inv.applicationId]);
      await sql(
        `UPDATE "Candidate" SET email = $1
         WHERE id = (SELECT "candidateId" FROM "Interview" WHERE id = $2)`,
        [stored, inv.interviewId],
      );
      expect(await interviewState(inv.client, inv.applicationId)).toBe('available');
      const resendPath = inv.path.replace('interview-session', 'resend-invitation');
      expect((await inv.client.post(resendPath)).status).toBe(202);
      expect((await inv.client.post(inv.path)).status).toBe(200);
    });

    it('signing out or deleting the account also clears the interview session cookie', async () => {
      const expectCleared = (res: Response) => {
        const cleared = res.headers
          .getSetCookie()
          .find((line) => line.startsWith(`${CANDIDATE_SESSION_COOKIE}=;`));
        expect(cleared).toBeDefined();
        expect(cleared).toContain('Path=/api/v1/candidate');
        expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
      };

      const out = await invitedApplication('Logout Interview Job');
      expect((await out.client.post(out.path)).status).toBe(200);
      expect((await out.client.get('/v1/candidate/interview')).status).toBe(200);
      const logout = await out.client.post('/v1/candidate-auth/logout');
      expect(logout.status).toBe(204);
      expectCleared(logout);
      expect(out.client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
      expect((await out.client.get('/v1/candidate/interview')).status).toBe(401);

      const del = await invitedApplication('Delete Interview Job');
      expect((await del.client.post(del.path)).status).toBe(200);
      const deleted = await del.client.post('/v1/candidate-account/delete', {
        confirmEmail: del.email,
      });
      expect(deleted.status).toBe(204);
      expectCleared(deleted);
      expect(del.client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
      expect((await del.client.get('/v1/candidate/interview')).status).toBe(401);
    });

    it('refuses completed, cancelled and deletion-requested interviews', async () => {
      const inv = await invitedApplication('Closed Interview Job');
      // Calificando el reto: la defensa sigue, se puede entrar. Evaluando: ya terminó su parte.
      await sql(`UPDATE "Interview" SET status = 'GRADING' WHERE id = $1`, [inv.interviewId]);
      expect(await interviewState(inv.client, inv.applicationId)).toBe('available');
      await sql(`UPDATE "Interview" SET status = 'EVALUATING' WHERE id = $1`, [inv.interviewId]);
      expect(await interviewState(inv.client, inv.applicationId)).toBe('in_review');
      expect((await inv.client.post(inv.path)).status).toBe(409);

      await sql(`UPDATE "Interview" SET status = 'COMPLETED' WHERE id = $1`, [inv.interviewId]);
      expect(await interviewState(inv.client, inv.applicationId)).toBe('completed');
      expect((await inv.client.post(inv.path)).status).toBe(409);

      await sql(`UPDATE "Interview" SET status = 'CANCELLED' WHERE id = $1`, [inv.interviewId]);
      expect(await interviewState(inv.client, inv.applicationId)).toBe('closed');
      expect((await inv.client.post(inv.path)).status).toBe(409);

      await sql(
        `UPDATE "Interview" SET status = 'INVITED', "dataDeletionRequestedAt" = now() WHERE id = $1`,
        [inv.interviewId],
      );
      expect(await interviewState(inv.client, inv.applicationId)).toBe('closed');
      expect((await inv.client.post(inv.path)).status).toBe(409);
      expect(inv.client.cookies.has(CANDIDATE_SESSION_COOKIE)).toBe(false);
    });

    it('answers 409 when the application has no interview yet', async () => {
      const { client } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(client);
      const noInvite = await createJob(owner.client, orgId, { title: 'No Invite Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${noInvite.id}/publish`, { published: true });
      const applied = candidateAccountAppliedSchema.parse(
        await (await applyWith(client, noInvite.id)).json(),
      );
      expect(applied.application.interview).toBeNull();
      expect(
        (
          await client.post(
            `/v1/candidate-account/applications/${applied.application.id}/interview-session`,
          )
        ).status,
      ).toBe(409);
    });
  });

  describe('anti-BOLA', () => {
    it('candidate A cannot read or act on candidate B data', async () => {
      const a = await signIn(uniqueEmail('a'));
      const b = await signIn(uniqueEmail('b'));
      await b.client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(b.client);
      const other = await createJob(owner.client, orgId, { title: 'Bola Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${other.id}/publish`, { published: true });
      const applied = candidateAccountAppliedSchema.parse(
        await (await applyWith(b.client, other.id)).json(),
      );
      const listA = candidateApplicationListSchema.parse(
        await (await a.client.get('/v1/candidate-account/applications')).json(),
      );
      expect(listA.items).toEqual([]);
      expect(
        (
          await a.client.post(
            `/v1/candidate-account/applications/${applied.application.id}/delete-data`,
          )
        ).status,
      ).toBe(404);
      const exportA = candidateDataExportSchema.parse(
        await (await a.client.get('/v1/candidate-account/export')).json(),
      );
      expect(exportA.profile.email).toBe(a.email);
      expect(exportA.applications).toEqual([]);
      expect(exportA.cvFiles).toEqual([]);
    });

    it('a candidate can never read, replace or delete another account CV', async () => {
      const a = await signIn(uniqueEmail('cv-a'));
      const b = await signIn(uniqueEmail('cv-b'));
      await uploadCv(b.client, tinyPdf('B es'), 'es');
      await uploadCv(b.client, tinyPdf('B en'), 'en');
      const keysB = await cvKeys(b.email);
      const idB = await accountId(b.email);

      // El id de la cuenta sale solo de la sesión: A ve sus CV (ninguno), nunca los de B.
      expect((await a.client.get('/v1/candidate-account/cv/es/url')).status).toBe(404);
      expect((await a.client.delete('/v1/candidate-account/cv/en')).status).toBe(404);
      // Rutas con un id ajeno no existen (ninguna ruta recibe el id de la cuenta).
      expect((await a.client.get(`/v1/candidate-account/${idB}/cv/es/url`)).status).toBe(404);
      expect((await a.client.delete(`/v1/candidate-account/cv/en?accountId=${idB}`)).status).toBe(
        404,
      );
      // Subir con la sesión de A solo crea el CV de A.
      expect((await uploadCv(a.client, tinyPdf('A es'), 'es')).status).toBe(200);
      expect(await cvKeys(b.email)).toEqual(keysB);
      expect(storage().objects.has(keysB.es ?? '')).toBe(true);
      expect(storage().objects.has(keysB.en ?? '')).toBe(true);
      const urlA = (await (await a.client.get('/v1/candidate-account/cv/es/url')).json()) as {
        url: string;
      };
      expect(decodeURIComponent(urlA.url)).not.toContain(idB);
    });

    it('RLS: the app role only sees the authenticated account and its applications', async () => {
      const a = await signIn(uniqueEmail('rls-a'));
      const b = await signIn(uniqueEmail('rls-b'));
      const ids = await sql<{ id: string; email: string }>(
        'SELECT id, email FROM "CandidateAccount" WHERE email = ANY($1)',
        [[a.email, b.email]],
      );
      const idA = ids.find((r) => r.email === a.email)?.id ?? '';
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query(`SELECT set_config('app.current_candidate_account', $1, true)`, [idA]);
        const accounts = await pg.query('SELECT id FROM "CandidateAccount"');
        expect(accounts.rows.map((r: { id: string }) => r.id)).toEqual([idA]);
        const tokens = await pg.query(
          'SELECT DISTINCT "candidateAccountId" FROM "CandidateRefreshToken"',
        );
        expect(
          tokens.rows.map((r: { candidateAccountId: string }) => r.candidateAccountId),
        ).toEqual([idA]);
        // CV: solo los de la cuenta; escribir uno de otra cuenta lo rechaza RLS.
        const cvs = await pg.query(
          'SELECT DISTINCT "candidateAccountId" FROM "CandidateAccountCv"',
        );
        expect(
          cvs.rows.every((r: { candidateAccountId: string }) => r.candidateAccountId === idA),
        ).toBe(true);
        const idB = ids.find((r) => r.email === b.email)?.id ?? '';
        await expect(
          pg.query(
            `UPDATE "CandidateAccountCv" SET "sizeBytes" = 1 WHERE "candidateAccountId" = $1 RETURNING id`,
            [idB],
          ),
        ).resolves.toMatchObject({ rowCount: 0 });
        await pg.query('SAVEPOINT cv');
        await expect(
          pg.query(
            `INSERT INTO "CandidateAccountCv" (id, "candidateAccountId", language, key, "sizeBytes", "uploadedAt")
             VALUES ($1, $2, 'es', $3, 10, now())`,
            [randomUUID(), idB, `candidate-accounts/${idB}/es-${randomUUID()}.pdf`],
          ),
        ).rejects.toThrow(/row-level security/);
        await pg.query('ROLLBACK TO SAVEPOINT cv');
        // Ninguna tabla de empresa visible (salvo sus propias aplicaciones, que no tiene).
        for (const table of [
          'Organization',
          'Job',
          'Candidate',
          'Application',
          'User',
          'Interview',
        ]) {
          const rows = await pg.query(`SELECT 1 FROM "${table}"`);
          expect(rows.rowCount, table).toBe(0);
        }
        // Escribir otra cuenta o una aplicación: rechazado por RLS.
        await expect(
          pg.query(`UPDATE "CandidateAccount" SET name = 'x' WHERE email = $1 RETURNING id`, [
            b.email,
          ]),
        ).resolves.toMatchObject({ rowCount: 0 });
        await pg.query('SAVEPOINT s');
        await expect(
          pg.query(
            `INSERT INTO "CandidateAccount" (id, email, "emailVerifiedAt", name, "consentVersion", "consentedAt", "updatedAt")
             VALUES ($1, $2, now(), 'X', 'v', now(), now())`,
            [randomUUID(), uniqueEmail('evil')],
          ),
        ).rejects.toThrow(/row-level security/);
        await pg.query('ROLLBACK TO SAVEPOINT s');
        await pg.query('ROLLBACK');
      });
      // Sin contexto: nada visible.
      await withPg(TEST_DB.appUrl, async (pg) => {
        expect((await pg.query('SELECT 1 FROM "CandidateAccount"')).rowCount).toBe(0);
        expect((await pg.query('SELECT 1 FROM "CandidateMagicLink"')).rowCount).toBe(0);
        expect((await pg.query('SELECT 1 FROM "CandidateAccountCv"')).rowCount).toBe(0);
      });
      // Un contexto de empresa no ve cuentas de candidato.
      await withPg(TEST_DB.appUrl, async (pg) => {
        await pg.query('BEGIN');
        await pg.query(`SELECT set_config('app.current_org', $1, true)`, [orgId]);
        await pg.query(`SELECT set_config('app.lookup_email', $1, true)`, [a.email]);
        expect((await pg.query('SELECT 1 FROM "CandidateAccount"')).rowCount).toBe(0);
        expect((await pg.query('SELECT 1 FROM "CandidateAccountCv"')).rowCount).toBe(0);
        await pg.query('ROLLBACK');
      });
    });
  });

  describe('privacy', () => {
    it('exports profile and applications as a JSON download', async () => {
      const { client, email } = await signIn();
      const res = await client.get('/v1/candidate-account/export');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toContain('attachment');
      const data = candidateDataExportSchema.parse(await res.json());
      expect(data.profile.email).toBe(email);
      expect(data.consent.version).toBe(CANDIDATE_ACCOUNT_CONSENT_VERSION);
      expect(Date.parse(data.consent.acceptedAt)).not.toBeNaN();
      expect(Date.parse(data.emailVerifiedAt)).not.toBeNaN();
      expect(data.format).toBe('hiremind-candidate-export@2');
      expect(data.cvFiles).toEqual([]);
      await uploadCv(client, tinyPdf('es'), 'es');
      await uploadCv(client, tinyPdf('en'), 'en');
      const withCv = candidateDataExportSchema.parse(
        await (await client.get('/v1/candidate-account/export')).json(),
      );
      expect(withCv.cvFiles.map((file) => file.language)).toEqual(['es', 'en']);
      for (const file of withCv.cvFiles) {
        expect(file.url).toContain('X-Amz-Expires=300');
        expect(file.sizeBytes).toBeGreaterThan(0);
      }
      expect(Object.keys(withCv.profile.cvs).sort()).toEqual(['en', 'es']);
    });

    it('deletes the account, both CVs and sessions; org applications stay under org rules', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(client, tinyPdf('es'), 'es');
      await uploadCv(client, tinyPdf('en'), 'en');
      const keys = await cvKeys(email);
      expect(Object.keys(keys).sort()).toEqual(['en', 'es']);
      const delJob = await createJob(owner.client, orgId, { title: 'Delete Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${delJob.id}/publish`, { published: true });
      expect((await applyWith(client, delJob.id)).status).toBe(201);
      const [account] = await sql<{ id: string }>(
        'SELECT id FROM "CandidateAccount" WHERE email = $1',
        [email],
      );
      // Un objeto del CV único de antes que no llegó a copiarse también se borra.
      const legacyKey = `candidate-accounts/${account?.id ?? 'x'}/${randomUUID()}.pdf`;
      await storage().put({
        key: legacyKey,
        body: tinyPdf('legacy'),
        contentType: 'application/pdf',
      });
      await sql(`UPDATE "CandidateAccount" SET "cvKey" = $2, "cvSizeBytes" = 10 WHERE id = $1`, [
        account?.id,
        legacyKey,
      ]);

      expect(
        (await client.post('/v1/candidate-account/delete', { confirmEmail: 'x@example.test' }))
          .status,
      ).toBe(400);
      const access = client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.access)?.value ?? '';
      const res = await client.post('/v1/candidate-account/delete', { confirmEmail: email });
      expect(res.status).toBe(204);
      expect(client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.access)).toBe(false);

      expect(await sql('SELECT 1 FROM "CandidateAccount" WHERE email = $1', [email])).toHaveLength(
        0,
      );
      expect(
        await sql('SELECT 1 FROM "CandidateRefreshToken" WHERE "candidateAccountId" = $1', [
          account?.id,
        ]),
      ).toHaveLength(0);
      expect(storage().objects.has(keys.es ?? '')).toBe(false);
      expect(storage().objects.has(keys.en ?? '')).toBe(false);
      expect(storage().objects.has(legacyKey)).toBe(false);
      expect(
        await sql('SELECT 1 FROM "CandidateAccountCv" WHERE "candidateAccountId" = $1', [
          account?.id,
        ]),
      ).toHaveLength(0);
      // La aplicación enviada sigue en la empresa, sin vínculo a la cuenta.
      const apps = await sql<{ candidateAccountId: string | null; status: string }>(
        'SELECT "candidateAccountId", status FROM "Application" WHERE "organizationId" = $1 AND email = $2',
        [orgId, email],
      );
      expect(apps).toEqual([{ candidateAccountId: null, status: 'NEW' }]);
      // El access token anterior (aún vigente) ya no sirve.
      const stale = new HttpClient(t.baseUrl);
      stale.cookies.set(CANDIDATE_ACCOUNT_COOKIES.access, { value: access, attributes: [] });
      expect((await stale.get('/v1/candidate-account/profile')).status).toBe(401);
    });

    it('deletes the data at one org from my applications', async () => {
      const { client, email } = await signIn();
      await client.put('/v1/candidate-account/profile', PROFILE_INPUT);
      await uploadCv(client);
      const dataJob = await createJob(owner.client, orgId, { title: 'Data Job' });
      await owner.client.post(`/v1/orgs/${orgId}/jobs/${dataJob.id}/publish`, { published: true });
      const applied = candidateAccountAppliedSchema.parse(
        await (await applyWith(client, dataJob.id)).json(),
      );
      await t.queue.drain();
      const res = await client.post(
        `/v1/candidate-account/applications/${applied.application.id}/delete-data`,
      );
      expect(res.status).toBe(202);
      expect(
        await sql('SELECT 1 FROM "Application" WHERE "organizationId" = $1 AND email = $2', [
          orgId,
          email,
        ]),
      ).toHaveLength(0);
      expect(
        await sql('SELECT 1 FROM "Candidate" WHERE "organizationId" = $1 AND email = $2', [
          orgId,
          email,
        ]),
      ).toHaveLength(0);
      const list = candidateApplicationListSchema.parse(
        await (await client.get('/v1/candidate-account/applications')).json(),
      );
      expect(list.items).toEqual([]);
    });
  });

  describe('google sign-in (candidate realm)', () => {
    async function start(client: HttpClient, query: string): Promise<URL> {
      const res = await client.get(`/v1/candidate-auth/google/start${query}`);
      expect(res.status).toBe(302);
      return new URL(res.headers.get('location') ?? '');
    }

    async function callback(client: HttpClient, params: Record<string, string>): Promise<string> {
      const res = await client.get(
        `/v1/candidate-auth/google/callback?${new URLSearchParams(params).toString()}`,
      );
      expect(res.status).toBe(302);
      return res.headers.get('location') ?? '';
    }

    it('uses its own callback and cookie, and asks for consent before creating an account', async () => {
      const client = new HttpClient(t.baseUrl);
      const url = await start(client, '?returnTo=/careers/x');
      expect(url.searchParams.get('redirect_uri')).toBe(
        `${TEST_ORIGIN}/api/v1/candidate-auth/google/callback`,
      );
      expect(client.cookies.get(CANDIDATE_ACCOUNT_COOKIES.oauth)?.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/candidate-auth/google']),
      );
      expect(client.cookies.has(GOOGLE_COOKIES.oauth)).toBe(false);
      const email = uniqueEmail('g-noconsent');
      const location = await callback(client, {
        state: url.searchParams.get('state') ?? '',
        code: google.issueCode({ sub: googleSubject(), email }),
      });
      expect(location).toBe('/candidate/sign-in?error=consent_required');
      expect(await sql('SELECT 1 FROM "CandidateAccount" WHERE email = $1', [email])).toHaveLength(
        0,
      );
    });

    it('creates the account with consent and redirects to a sanitized returnTo', async () => {
      const client = new HttpClient(t.baseUrl);
      const url = await start(
        client,
        `?returnTo=${encodeURIComponent(`/careers/${slug}/${job.id}`)}&consent=${CANDIDATE_ACCOUNT_CONSENT_VERSION}`,
      );
      const email = uniqueEmail('g-new');
      const location = await callback(client, {
        state: url.searchParams.get('state') ?? '',
        code: google.issueCode({ sub: googleSubject(), email, name: 'Grace H' }),
      });
      expect(location).toBe(`/careers/${slug}/${job.id}`);
      expect(client.cookies.has(CANDIDATE_ACCOUNT_COOKIES.access)).toBe(true);
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);
      const me = await client.get('/v1/candidate-auth/me');
      expect(((await me.json()) as { account: { name: string } }).account.name).toBe('Grace H');
      // Un returnTo de /app nunca se sigue.
      const other = new HttpClient(t.baseUrl);
      const url2 = await start(
        other,
        `?returnTo=/app&consent=${CANDIDATE_ACCOUNT_CONSENT_VERSION}`,
      );
      const location2 = await callback(other, {
        state: url2.searchParams.get('state') ?? '',
        code: google.issueCode({ sub: googleSubject(), email: uniqueEmail('g-app') }),
      });
      expect(location2).toBe('/candidate/profile');
    });

    it('accepts every accepted notice version on Google start and rejects unknown ones', async () => {
      for (const consentVersion of CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED) {
        const client = new HttpClient(t.baseUrl);
        const url = await start(client, `?consent=${consentVersion}`);
        const email = uniqueEmail('g-rollout');
        expect(
          await callback(client, {
            state: url.searchParams.get('state') ?? '',
            code: google.issueCode({ sub: googleSubject(), email }),
          }),
        ).toBe('/candidate/profile');
        const [row] = await sql<{ consentVersion: string }>(
          'SELECT "consentVersion" FROM "CandidateAccount" WHERE email = $1',
          [email],
        );
        expect(row?.consentVersion).toBe(consentVersion);
      }
      const res = await new HttpClient(t.baseUrl).get(
        '/v1/candidate-auth/google/start?consent=candidate-account-1999-01',
      );
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/candidate/sign-in?error=google_failed');
    });

    it('links Google to an existing magic-link account by verified email', async () => {
      const { email } = await signIn();
      const client = new HttpClient(t.baseUrl);
      const url = await start(client, '');
      const sub = googleSubject();
      const location = await callback(client, {
        state: url.searchParams.get('state') ?? '',
        code: google.issueCode({ sub, email }),
      });
      expect(location).toBe('/candidate/profile');
      const profile = candidateAccountProfileSchema.parse(
        await (await client.get('/v1/candidate-account/profile')).json(),
      ) satisfies CandidateAccountProfile;
      expect(profile.signInMethods.sort()).toEqual(['email', 'google']);
      expect(profile.email).toBe(email);
    });

    it('records a re-accepted notice version when an existing account signs in with Google', async () => {
      const [first, second] = CANDIDATE_ACCOUNT_CONSENT_VERSIONS_ACCEPTED;
      const consentOf = async (email: string) =>
        (
          await sql<{ consentVersion: string; consentedAt: Date }>(
            'SELECT "consentVersion", "consentedAt" FROM "CandidateAccount" WHERE email = $1',
            [email],
          )
        )[0];
      const email = uniqueEmail('g-reaccept');
      const magic = new HttpClient(t.baseUrl);
      await requestLink(magic, email, { consentVersion: first });
      await magic.post('/v1/candidate-auth/magic-link/verify', {
        token: magicToken(t.email.lastTo(email)?.text),
      });
      const created = await consentOf(email);
      expect(created?.consentVersion).toBe(first);

      const sub = googleSubject();
      const viaGoogle = async (query: string) => {
        const client = new HttpClient(t.baseUrl);
        const url = await start(client, query);
        return callback(client, {
          state: url.searchParams.get('state') ?? '',
          code: google.issueCode({ sub, email }),
        });
      };

      // Vincula por correo marcando la casilla con otra versión aceptada: queda la enviada.
      expect(await viaGoogle(`?consent=${second}`)).toBe('/candidate/profile');
      const linked = await consentOf(email);
      expect(linked?.consentVersion).toBe(second);
      expect(linked?.consentedAt.getTime()).toBeGreaterThan(created?.consentedAt.getTime() ?? 0);

      // Ya vinculada, sin casilla: no cambia nada.
      expect(await viaGoogle('')).toBe('/candidate/profile');
      expect(await consentOf(email)).toEqual(linked);

      // Ya vinculada, con la misma versión: tampoco cambia la fecha.
      expect(await viaGoogle(`?consent=${second}`)).toBe('/candidate/profile');
      expect(await consentOf(email)).toEqual(linked);

      // Ya vinculada, con otra versión: queda la enviada.
      expect(await viaGoogle(`?consent=${first}`)).toBe('/candidate/profile');
      expect((await consentOf(email))?.consentVersion).toBe(first);
    });

    it('rejects a state mismatch, a forged cookie and unverified emails', async () => {
      const client = new HttpClient(t.baseUrl);
      await start(client, `?consent=${CANDIDATE_ACCOUNT_CONSENT_VERSION}`);
      expect(
        await callback(client, {
          state: 'x'.repeat(43),
          code: google.issueCode({ sub: googleSubject(), email: uniqueEmail() }),
        }),
      ).toBe('/candidate/sign-in?error=google_state');

      // La cookie OIDC de empresa (otro propósito) no sirve como la del candidato.
      const orgFlow = new HttpClient(t.baseUrl);
      const orgStart = await orgFlow.get('/v1/auth/google/start');
      const orgUrl = new URL(orgStart.headers.get('location') ?? '');
      const forged = new HttpClient(t.baseUrl);
      forged.cookies.set(CANDIDATE_ACCOUNT_COOKIES.oauth, {
        value: orgFlow.cookies.get(GOOGLE_COOKIES.oauth)?.value ?? '',
        attributes: [],
      });
      expect(
        await callback(forged, {
          state: orgUrl.searchParams.get('state') ?? '',
          code: google.issueCode({ sub: googleSubject(), email: uniqueEmail() }),
        }),
      ).toBe('/candidate/sign-in?error=google_state');

      const unverified = new HttpClient(t.baseUrl);
      const url = await start(unverified, `?consent=${CANDIDATE_ACCOUNT_CONSENT_VERSION}`);
      expect(
        await callback(unverified, {
          state: url.searchParams.get('state') ?? '',
          code: google.issueCode({
            sub: googleSubject(),
            email: uniqueEmail(),
            emailVerified: false,
          }),
        }),
      ).toBe('/candidate/sign-in?error=google_unverified');
    });

    it('links guest applications only after Google confirms the email', async () => {
      const email = uniqueEmail('g-guest');
      const anon = new HttpClient(t.baseUrl);
      const res = await anon.upload(
        `/v1/careers/${slug}/jobs/${job.id}/applications`,
        cvForm({
          name: 'Guest Person',
          email,
          consent: 'true',
          consentVersion: CAREERS_CONSENT_VERSION,
          turnstileToken: 'valid-token',
          locale: 'es',
        }),
      );
      expect(res.status).toBe(202);
      const token = /\/careers\/confirm#([A-Za-z0-9_-]+)/.exec(
        t.email.lastTo(email)?.text ?? '',
      )?.[1];
      expect((await anon.post('/v1/careers/applications/confirm', { token })).status).toBe(200);
      const linked = async () =>
        (
          await sql<{ candidateAccountId: string | null }>(
            'SELECT "candidateAccountId" FROM "Application" WHERE "jobId" = $1 AND email = $2',
            [job.id, email],
          )
        )[0]?.candidateAccountId ?? null;

      const sub = googleSubject();
      const unverified = new HttpClient(t.baseUrl);
      const url = await start(unverified, `?consent=${CANDIDATE_ACCOUNT_CONSENT_VERSION}`);
      expect(
        await callback(unverified, {
          state: url.searchParams.get('state') ?? '',
          code: google.issueCode({ sub, email, emailVerified: false }),
        }),
      ).toBe('/candidate/sign-in?error=google_unverified');
      expect(await linked()).toBeNull();

      const client = new HttpClient(t.baseUrl);
      const url2 = await start(client, `?consent=${CANDIDATE_ACCOUNT_CONSENT_VERSION}`);
      await callback(client, {
        state: url2.searchParams.get('state') ?? '',
        code: google.issueCode({ sub, email }),
      });
      expect(await linked()).not.toBeNull();
      const list = candidateApplicationListSchema.parse(
        await (await client.get('/v1/candidate-account/applications')).json(),
      );
      expect(list.items.map((i) => i.jobTitle)).toEqual(['Account Backend']);

      // Cuenta hallada por `sub` con otro correo verificado ahora en Google (la persona cambió de
      // correo): el correo guardado no se verificó en este inicio de sesión, no se vincula nada.
      await sql(
        'UPDATE "Application" SET "candidateAccountId" = NULL WHERE "jobId" = $1 AND email = $2',
        [job.id, email],
      );
      const changed = new HttpClient(t.baseUrl);
      const url3 = await start(changed, '');
      expect(
        await callback(changed, {
          state: url3.searchParams.get('state') ?? '',
          code: google.issueCode({ sub, email: uniqueEmail('g-changed') }),
        }),
      ).toBe('/candidate/profile');
      expect(await linked()).toBeNull();
      // Con el correo de la cuenta verificado otra vez, sí.
      const again = new HttpClient(t.baseUrl);
      const url4 = await start(again, '');
      await callback(again, {
        state: url4.searchParams.get('state') ?? '',
        code: google.issueCode({ sub, email }),
      });
      expect(await linked()).not.toBeNull();
    });
  });

  describe('global import cap', () => {
    it('stops at the global daily cap across accounts', async () => {
      const { client } = await signIn();
      t.ai.respond('candidate_profile_import', () => EXTRACTION);
      // Simula el tope ya consumido por otras cuentas hoy.
      await sql(
        `INSERT INTO "AiCall" (id, "organizationId", task, provider, model, "promptRef", "inputTokens",
           "outputTokens", "costUsd", "latencyMs", success, "correlationId")
         SELECT gen_random_uuid(), NULL, 'candidate_profile_import', 'fake', 'm', 'p@1', 1, 1, 0, 1, true,
           'candidate-account:' || gen_random_uuid()::text
         FROM generate_series(1, 100)`,
      );
      const res = await client.upload(
        '/v1/candidate-account/import',
        cvForm({}, { bytes: tinyPdf() }),
      );
      expect(res.status).toBe(429);
      expect(t.ai.calls).toHaveLength(0);
      await sql(`DELETE FROM "AiCall" WHERE "promptRef" = 'p@1'`);
    });
  });
});

describe('candidate account rate limits (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ env: ENV, rateLimiter: new InMemoryRateLimiter() });
  });

  afterAll(async () => {
    await t.close();
  });

  it('limits magic links per email silently (neutral 202, no extra emails)', async () => {
    const email = uniqueEmail('flood');
    const client = new HttpClient(t.baseUrl);
    for (let i = 0; i < 5; i += 1) {
      const res = await client.post('/v1/candidate-auth/magic-link', {
        email,
        locale: 'en',
        consent: true,
        consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
      });
      expect(res.status).toBe(202);
    }
    expect(t.email.sent.filter((m) => m.to === email)).toHaveLength(3);
  });

  it('limits opening interviews per account', async () => {
    const email = uniqueEmail('open-flood');
    const client = new HttpClient(t.baseUrl);
    await client.post('/v1/candidate-auth/magic-link', {
      email,
      locale: 'es',
      consent: true,
      consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
    });
    const token = magicToken(t.email.lastTo(email)?.text);
    expect((await client.post('/v1/candidate-auth/magic-link/verify', { token })).status).toBe(200);
    const path = `/v1/candidate-account/applications/${randomUUID()}/interview-session`;
    const statuses: number[] = [];
    for (let i = 0; i < 31; i += 1) statuses.push((await client.post(path)).status);
    expect(statuses.slice(0, 30).every((s) => s === 404)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('limits AI imports per IP', async () => {
    t.ai.respond('candidate_profile_import', () => EXTRACTION);
    const statuses: number[] = [];
    // Cuentas distintas desde la misma IP: el guard corta antes del tope por cuenta.
    for (let i = 0; i < 4; i += 1) {
      const email = uniqueEmail(`ip-${String(i)}`);
      const client = new HttpClient(t.baseUrl);
      await client.post('/v1/candidate-auth/magic-link', {
        email,
        locale: 'es',
        consent: true,
        consentVersion: CANDIDATE_ACCOUNT_CONSENT_VERSION,
      });
      await client.post('/v1/candidate-auth/magic-link/verify', {
        token: magicToken(t.email.lastTo(email)?.text),
      });
      for (let j = 0; j < 3; j += 1) {
        const res = await client.upload(
          '/v1/candidate-account/import',
          cvForm({}, { bytes: tinyPdf() }),
        );
        statuses.push(res.status);
      }
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(10);
    expect(statuses.slice(10).every((s) => s === 429)).toBe(true);
  });
});
