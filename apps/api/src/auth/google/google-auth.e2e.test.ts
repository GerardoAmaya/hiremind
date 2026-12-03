import { createHash } from 'node:crypto';
import {
  AUTH_COOKIES,
  authProvidersResponseSchema,
  errorResponseSchema,
  GOOGLE_COOKIES,
  googlePendingResponseSchema,
  invitationResponseSchema,
  sessionResponseSchema,
} from '@hiremind/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FakeGoogleOidcClient,
  googleSubject,
  type FakeGoogleProfile,
} from '../../test/fake-google.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  TEST_ORIGIN,
  type TestApp,
  uniqueEmail,
} from '../../test/test-app.js';
import { TEST_DB, withPg } from '../../test/test-db.js';

const CLIENT_ID = '1234567890-test.apps.googleusercontent.com';

/** Inicia el flujo y devuelve los parámetros que Google recibiría. */
async function start(client: HttpClient, query = ''): Promise<URL> {
  const res = await client.get(`/v1/auth/google/start${query}`);
  expect(res.status).toBe(302);
  return new URL(res.headers.get('location') ?? '');
}

/** Vuelve de Google con el code del perfil y el state dado; devuelve la Location final. */
async function callback(client: HttpClient, params: Record<string, string>): Promise<string> {
  const res = await client.get(
    `/v1/auth/google/callback?${new URLSearchParams(params).toString()}`,
  );
  expect(res.status).toBe(302);
  return res.headers.get('location') ?? '';
}

describe('google sign-in (e2e)', () => {
  let t: TestApp;
  let google: FakeGoogleOidcClient;

  /** Flujo completo con un perfil de Google. */
  async function signIn(
    profile: FakeGoogleProfile,
    query = '',
    client = new HttpClient(t.baseUrl),
  ): Promise<{ client: HttpClient; location: string }> {
    const authorize = await start(client, query);
    const location = await callback(client, {
      state: authorize.searchParams.get('state') ?? '',
      code: google.issueCode(profile),
      scope: 'openid email profile',
    });
    return { client, location };
  }

  beforeAll(async () => {
    google = new FakeGoogleOidcClient();
    t = await createTestApp({
      env: { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'test-google-secret' },
      googleOidc: google,
    });
  });

  afterAll(async () => {
    await t.close();
  });

  describe('start', () => {
    it('advertises the provider', async () => {
      const res = await new HttpClient(t.baseUrl).get('/v1/auth/providers');
      expect(authProvidersResponseSchema.parse(await res.json())).toEqual({ google: true });
    });

    it('redirects to Google with state, nonce and PKCE S256 in a hardened cookie', async () => {
      const client = new HttpClient(t.baseUrl);
      const url = await start(client, '?intent=login');
      expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      const p = url.searchParams;
      expect(p.get('client_id')).toBe(CLIENT_ID);
      expect(p.get('redirect_uri')).toBe(`${TEST_ORIGIN}/api/v1/auth/google/callback`);
      expect(p.get('response_type')).toBe('code');
      expect(p.get('scope')).toBe('openid email profile');
      expect(p.get('prompt')).toBe('select_account');
      expect(p.get('code_challenge_method')).toBe('S256');
      expect(p.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(p.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(p.get('state')).not.toBe(p.get('nonce'));

      const cookie = client.cookies.get(GOOGLE_COOKIES.oauth);
      expect(cookie?.attributes).toEqual(
        expect.arrayContaining([
          'HttpOnly',
          'SameSite=Lax',
          'Path=/api/v1/auth/google',
          'Max-Age=600',
        ]),
      );

      // El verificador PKCE que se canjea corresponde al challenge enviado a Google.
      await callback(client, {
        state: p.get('state') ?? '',
        code: google.issueCode({ sub: googleSubject(), email: uniqueEmail('pkce') }),
      });
      const exchange = google.exchanges.at(-1);
      expect(exchange?.redirectUri).toBe(`${TEST_ORIGIN}/api/v1/auth/google/callback`);
      expect(
        createHash('sha256')
          .update(exchange?.codeVerifier ?? '')
          .digest('base64url'),
      ).toBe(p.get('code_challenge'));
    });

    it('rejects unknown query params and invite intent without a token', async () => {
      const client = new HttpClient(t.baseUrl);
      const extra = await client.get(
        '/v1/auth/google/start?intent=login&redirect_uri=https://evil.com',
      );
      expect(extra.headers.get('location')).toBe('/login?error=google_failed');
      const invite = await client.get('/v1/auth/google/start?intent=invite');
      expect(invite.headers.get('location')).toBe('/login?error=google_invite');
      expect(client.cookies.has(GOOGLE_COOKIES.oauth)).toBe(false);
    });
  });

  describe('callback validation', () => {
    it('fails with google_state without the oauth cookie', async () => {
      const client = new HttpClient(t.baseUrl);
      const url = await start(client);
      const stranger = new HttpClient(t.baseUrl);
      const location = await callback(stranger, {
        state: url.searchParams.get('state') ?? '',
        code: google.issueCode({ sub: googleSubject(), email: uniqueEmail() }),
      });
      expect(location).toBe('/login?error=google_state');
      expect(stranger.cookies.has(AUTH_COOKIES.access)).toBe(false);
    });

    it('fails with google_state on a state mismatch and burns the oauth cookie', async () => {
      const client = new HttpClient(t.baseUrl);
      const url = await start(client);
      const code = google.issueCode({ sub: googleSubject(), email: uniqueEmail() });
      expect(await callback(client, { state: 'x'.repeat(43), code })).toBe(
        '/login?error=google_state',
      );
      expect(client.cookies.has(GOOGLE_COOKIES.oauth)).toBe(false);
      // El state correcto ya no sirve: la cookie se descartó en el primer intento.
      expect(await callback(client, { state: url.searchParams.get('state') ?? '', code })).toBe(
        '/login?error=google_state',
      );
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);
    });

    it('rejects a forged oauth cookie (an access token is not an oauth transaction)', async () => {
      const { client } = await registerOrg(t.baseUrl);
      const access = client.cookies.get(AUTH_COOKIES.access)?.value ?? '';
      const attacker = new HttpClient(t.baseUrl);
      attacker.cookies.set(GOOGLE_COOKIES.oauth, { value: access, attributes: [] });
      const location = await callback(attacker, {
        state: 'x'.repeat(43),
        code: google.issueCode({ sub: googleSubject(), email: uniqueEmail() }),
      });
      expect(location).toBe('/login?error=google_state');
    });

    it('does not accept the oauth cookie as an access token', async () => {
      const client = new HttpClient(t.baseUrl);
      await start(client);
      const oauth = client.cookies.get(GOOGLE_COOKIES.oauth)?.value ?? '';
      client.cookies.set(AUTH_COOKIES.access, { value: oauth, attributes: [] });
      expect((await client.get('/v1/auth/me')).status).toBe(401);
    });

    it('maps a cancelled consent to google_cancelled', async () => {
      const client = new HttpClient(t.baseUrl);
      const url = await start(client);
      const location = await callback(client, {
        state: url.searchParams.get('state') ?? '',
        error: 'access_denied',
      });
      expect(location).toBe('/login?error=google_cancelled');
    });

    it('fails with google_failed on a nonce mismatch', async () => {
      const { location, client } = await signIn({
        sub: googleSubject(),
        email: uniqueEmail(),
        nonce: 'n'.repeat(43),
      });
      expect(location).toBe('/login?error=google_failed');
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);
    });

    it('fails with google_failed when the code exchange fails', async () => {
      const client = new HttpClient(t.baseUrl);
      const url = await start(client);
      const location = await callback(client, {
        state: url.searchParams.get('state') ?? '',
        code: 'unknown-code',
      });
      expect(location).toBe('/login?error=google_failed');
    });

    it('rejects unverified emails without creating anything', async () => {
      const email = uniqueEmail('unverified');
      const { location, client } = await signIn({
        sub: googleSubject(),
        email,
        emailVerified: false,
      });
      expect(location).toBe('/login?error=google_unverified');
      expect(client.cookies.has(GOOGLE_COOKIES.pending)).toBe(false);
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const users = await pg.query('SELECT 1 FROM "User" WHERE email = $1', [email]);
        expect(users.rowCount).toBe(0);
      });
    });
  });

  describe('new account', () => {
    it('asks for the organization, then creates owner, identity and session', async () => {
      const email = uniqueEmail('new');
      const sub = googleSubject();
      const { client, location } = await signIn({ sub, email, name: 'Grace Hopper', locale: 'en' });
      expect(location).toBe('/register/google');
      // No se crea nada hasta que la persona nombra su empresa.
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);
      const pendingCookie = client.cookies.get(GOOGLE_COOKIES.pending);
      expect(pendingCookie?.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/v1/auth/google']),
      );

      const pending = await client.get('/v1/auth/google/pending');
      expect(googlePendingResponseSchema.parse(await pending.json())).toEqual({
        email,
        name: 'Grace Hopper',
      });

      const res = await client.post('/v1/auth/google/complete', {
        organizationName: 'Navy Labs',
        locale: 'en',
      });
      expect(res.status).toBe(201);
      const body: unknown = await res.json();
      const session = sessionResponseSchema.parse(body);
      expect(session.role).toBe('OWNER');
      expect(session.user).toMatchObject({ email, name: 'Grace Hopper', locale: 'en' });
      expect(JSON.stringify(body)).not.toContain('isPlatformAdmin');
      expect(client.cookies.has(GOOGLE_COOKIES.pending)).toBe(false);
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(true);

      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const user = await pg.query<{ passwordHash: string | null; isPlatformAdmin: boolean }>(
          'SELECT "passwordHash", "isPlatformAdmin" FROM "User" WHERE id = $1',
          [session.user.id],
        );
        expect(user.rows[0]).toEqual({ passwordHash: null, isPlatformAdmin: false });
        const identity = await pg.query<{ provider: string; subject: string }>(
          'SELECT provider, subject FROM "OAuthIdentity" WHERE "userId" = $1',
          [session.user.id],
        );
        expect(identity.rows).toEqual([{ provider: 'GOOGLE', subject: sub }]);
        const audit = await pg.query<{ after: { via: string } }>(
          `SELECT after FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'organization.registered'`,
          [session.organization.id],
        );
        expect(audit.rows[0]?.after.via).toBe('google');
      });

      // Segunda entrada: por `sub`, directo a /app y a la misma empresa.
      const again = await signIn({ sub, email });
      expect(again.location).toBe('/app');
      const me = await again.client.get('/v1/auth/me');
      expect(sessionResponseSchema.parse(await me.json())).toEqual(session);

      // Repetir el complete con la misma cookie no crea otra cuenta ni otra empresa.
      if (pendingCookie === undefined) throw new Error('missing pending cookie');
      const replayer = new HttpClient(t.baseUrl);
      replayer.cookies.set(GOOGLE_COOKIES.pending, pendingCookie);
      const replay = await replayer.post('/v1/auth/google/complete', { organizationName: 'Again' });
      expect(replay.status).toBe(409);
    });

    it('password login for a Google-only account returns invalid_credentials', async () => {
      const email = uniqueEmail('google-only');
      const { client } = await signIn({ sub: googleSubject(), email });
      expect(
        (await client.post('/v1/auth/google/complete', { organizationName: 'Solo' })).status,
      ).toBe(201);
      const res = await new HttpClient(t.baseUrl).post('/v1/auth/login', {
        email,
        password: STRONG_PASSWORD,
      });
      expect(res.status).toBe(401);
      expect(errorResponseSchema.parse(await res.json()).error).toBe('invalid_credentials');
    });

    it('isPlatformAdmin cannot be set through registration', async () => {
      const res = await new HttpClient(t.baseUrl).post('/v1/auth/register', {
        email: uniqueEmail(),
        password: STRONG_PASSWORD,
        name: 'Mallory',
        organizationName: 'Evil Corp',
        isPlatformAdmin: true,
      });
      expect(res.status).toBe(400);
    });

    it('complete requires the pending cookie and a strict body', async () => {
      const stranger = new HttpClient(t.baseUrl);
      expect(
        (await stranger.post('/v1/auth/google/complete', { organizationName: 'X Corp' })).status,
      ).toBe(401);
      expect((await stranger.get('/v1/auth/google/pending')).status).toBe(401);

      const { client } = await signIn({ sub: googleSubject(), email: uniqueEmail() });
      const extra = await client.post('/v1/auth/google/complete', {
        organizationName: 'Evil Corp',
        isPlatformAdmin: true,
      });
      expect(extra.status).toBe(400);
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);
    });

    it('complete keeps the Origin check (CSRF)', async () => {
      const { client } = await signIn({ sub: googleSubject(), email: uniqueEmail() });
      const foreign = new HttpClient(t.baseUrl, 'https://evil.example');
      for (const [name, cookie] of client.cookies) foreign.cookies.set(name, cookie);
      const res = await foreign.post('/v1/auth/google/complete', { organizationName: 'Evil' });
      expect(res.status).toBe(403);
    });
  });

  describe('existing account', () => {
    it('links Google to an existing password account with the same verified email', async () => {
      const { email, session } = await registerOrg(t.baseUrl, 'Linked Org');
      const sub = googleSubject();
      const { client, location } = await signIn({ sub, email: email.toUpperCase() });
      expect(location).toBe('/app');
      const me = await client.get('/v1/auth/me');
      expect(sessionResponseSchema.parse(await me.json())).toEqual(session);

      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const identity = await pg.query<{ subject: string }>(
          'SELECT subject FROM "OAuthIdentity" WHERE "userId" = $1',
          [session.user.id],
        );
        expect(identity.rows).toEqual([{ subject: sub }]);
        const audit = await pg.query(
          `SELECT 1 FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'auth.google_linked'`,
          [session.organization.id],
        );
        expect(audit.rowCount).toBe(1);
      });

      // La contraseña sigue funcionando.
      const login = await new HttpClient(t.baseUrl).post('/v1/auth/login', {
        email,
        password: STRONG_PASSWORD,
      });
      expect(login.status).toBe(200);
    });

    it('does not link a second, different Google account to the same user', async () => {
      const { email } = await registerOrg(t.baseUrl);
      expect((await signIn({ sub: googleSubject(), email })).location).toBe('/app');
      expect((await signIn({ sub: googleSubject(), email })).location).toBe(
        '/login?error=google_failed',
      );
    });

    it('only follows whitelisted returnTo paths (no open redirect)', async () => {
      const { email } = await registerOrg(t.baseUrl);
      const sub = googleSubject();
      const ok = await signIn(
        { sub, email },
        `?returnTo=${encodeURIComponent('/app/jobs?tab=open')}`,
      );
      expect(ok.location).toBe('/app/jobs?tab=open');
      for (const attack of [
        '//evil.com',
        'https://evil.com',
        '/\\evil.com',
        '/app//evil.com',
        'javascript:alert(1)',
        '/login',
      ]) {
        const res = await signIn({ sub, email }, `?returnTo=${encodeURIComponent(attack)}`);
        expect(res.location).toBe('/app');
      }
    });
  });

  describe('invitations', () => {
    async function invite(email: string): Promise<{ token: string; orgId: string }> {
      const { client, session } = await registerOrg(t.baseUrl, 'Inviting Org');
      const res = await client.post(`/v1/orgs/${session.organization.id}/invitations`, {
        email,
        role: 'RECRUITER',
      });
      expect(res.status).toBe(201);
      const invitation = invitationResponseSchema.parse(await res.json());
      return { token: invitation.devOnlyToken ?? '', orgId: session.organization.id };
    }

    it('accepts an invitation with Google for a new person (no password)', async () => {
      const email = uniqueEmail('invitee');
      const { token, orgId } = await invite(email);
      const { client, location } = await signIn(
        { sub: googleSubject(), email, name: 'Invitee' },
        `?intent=invite&invite=${token}`,
      );
      expect(location).toBe('/app');
      const me = sessionResponseSchema.parse(await (await client.get('/v1/auth/me')).json());
      expect(me.organization.id).toBe(orgId);
      expect(me.role).toBe('RECRUITER');
      expect(me.user.name).toBe('Invitee');

      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const user = await pg.query<{ passwordHash: string | null }>(
          'SELECT "passwordHash" FROM "User" WHERE id = $1',
          [me.user.id],
        );
        expect(user.rows[0]?.passwordHash).toBeNull();
        const inv = await pg.query<{ acceptedAt: Date | null }>(
          'SELECT "acceptedAt" FROM "Invitation" WHERE "organizationId" = $1 AND email = $2',
          [orgId, email],
        );
        expect(inv.rows[0]?.acceptedAt).not.toBeNull();
      });
      // El token es de un solo uso.
      const reuse = await signIn({ sub: googleSubject(), email }, `?intent=invite&invite=${token}`);
      expect(reuse.location).toBe('/login?error=google_invite');
    });

    it('adds the membership to an existing account that signs in with Google', async () => {
      const { email } = await registerOrg(t.baseUrl, 'Home Org');
      const { token, orgId } = await invite(email);
      const { client, location } = await signIn(
        { sub: googleSubject(), email },
        `?intent=invite&invite=${token}`,
      );
      expect(location).toBe('/app');
      const me = sessionResponseSchema.parse(await (await client.get('/v1/auth/me')).json());
      expect(me.organization.id).toBe(orgId);
      expect(me.role).toBe('RECRUITER');
    });

    it('a Google-only account cannot accept an invitation with a password', async () => {
      const email = uniqueEmail('google-invitee');
      const { client } = await signIn({ sub: googleSubject(), email });
      expect(
        (await client.post('/v1/auth/google/complete', { organizationName: 'Own' })).status,
      ).toBe(201);
      const { token } = await invite(email);
      const res = await new HttpClient(t.baseUrl).post('/v1/invitations/accept', {
        token,
        name: 'Someone',
        password: STRONG_PASSWORD,
      });
      expect(res.status).toBe(401);
      expect(errorResponseSchema.parse(await res.json()).error).toBe('invalid_credentials');
    });

    it('rejects an invitation addressed to another email and leaves it unused', async () => {
      const { token, orgId } = await invite(uniqueEmail('intended'));
      const intruder = uniqueEmail('intruder');
      const { client, location } = await signIn(
        { sub: googleSubject(), email: intruder },
        `?intent=invite&invite=${token}`,
      );
      expect(location).toBe('/login?error=google_invite');
      expect(client.cookies.has(AUTH_COOKIES.access)).toBe(false);
      await withPg(TEST_DB.migrationUrl, async (pg) => {
        const inv = await pg.query<{ acceptedAt: Date | null }>(
          'SELECT "acceptedAt" FROM "Invitation" WHERE "organizationId" = $1',
          [orgId],
        );
        expect(inv.rows[0]?.acceptedAt).toBeNull();
        const users = await pg.query('SELECT 1 FROM "User" WHERE email = $1', [intruder]);
        expect(users.rowCount).toBe(0);
      });
    });
  });
});

describe('google sign-in disabled (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it('reports the provider as disabled and refuses to start', async () => {
    const client = new HttpClient(t.baseUrl);
    const providers = await client.get('/v1/auth/providers');
    expect(authProvidersResponseSchema.parse(await providers.json())).toEqual({ google: false });
    const res = await client.get('/v1/auth/google/start');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?error=google_disabled');
    const cb = await client.get('/v1/auth/google/callback?state=x&code=y');
    expect(cb.headers.get('location')).toBe('/login?error=google_disabled');
  });
});
