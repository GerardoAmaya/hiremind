import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { GoogleOidcError, verifyGoogleIdToken } from './google-oidc.client.js';

const CLIENT_ID = '1234567890-test.apps.googleusercontent.com';
const NONCE = 'n0nce-'.padEnd(43, 'x');

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

describe('verifyGoogleIdToken (local JWKS)', () => {
  let googleKey: Key;
  let attackerKey: Key;
  let jwks: JWTVerifyGetKey;

  beforeAll(async () => {
    const google = await generateKeyPair('RS256', { extractable: true });
    const attacker = await generateKeyPair('RS256', { extractable: true });
    googleKey = google.privateKey;
    attackerKey = attacker.privateKey;
    const publicJwk = await exportJWK(google.publicKey);
    jwks = createLocalJWKSet({ keys: [{ ...publicJwk, kid: 'google-1', alg: 'RS256' }] });
  });

  async function sign(
    overrides: JWTPayload = {},
    options: { key?: Key; kid?: string; expiresIn?: string; omit?: string[] } = {},
  ): Promise<string> {
    const full: JWTPayload = {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      azp: CLIENT_ID,
      sub: '109876543210987654321',
      email: 'Ada@Example.com',
      email_verified: true,
      nonce: NONCE,
      name: 'Ada Lovelace',
      ...overrides,
    };
    const omit = new Set(options.omit ?? []);
    const payload = Object.fromEntries(Object.entries(full).filter(([key]) => !omit.has(key)));
    return new SignJWT(payload)
      .setProtectedHeader({ alg: 'RS256', kid: options.kid ?? 'google-1' })
      .setIssuedAt()
      .setExpirationTime(options.expiresIn ?? '5m')
      .sign(options.key ?? googleKey);
  }

  const verify = (token: string, expectedNonce = NONCE) =>
    verifyGoogleIdToken(token, { clientId: CLIENT_ID, expectedNonce, jwks });

  it('accepts a valid token and normalizes the claims', async () => {
    const identity = await verify(await sign());
    expect(identity).toEqual({
      sub: '109876543210987654321',
      email: 'ada@example.com',
      emailVerified: true,
      name: 'Ada Lovelace',
      locale: undefined,
    });
  });

  it('accepts the legacy issuer without scheme', async () => {
    await expect(verify(await sign({ iss: 'accounts.google.com' }))).resolves.toBeTruthy();
  });

  it('only marks email as verified for a literal true', async () => {
    expect((await verify(await sign({ email_verified: 'true' }))).emailVerified).toBe(false);
    expect((await verify(await sign({ email_verified: false }))).emailVerified).toBe(false);
    expect((await verify(await sign({}, { omit: ['email_verified'] }))).emailVerified).toBe(false);
  });

  it.each([
    ['wrong audience', { aud: 'other-client.apps.googleusercontent.com' }],
    ['wrong issuer', { iss: 'https://evil.example' }],
    ['wrong azp', { azp: 'other-client.apps.googleusercontent.com' }],
    ['invalid email', { email: 'not-an-email' }],
  ])('rejects a token with %s', async (_label, overrides) => {
    await expect(verify(await sign(overrides))).rejects.toBeInstanceOf(GoogleOidcError);
  });

  it('rejects a nonce mismatch', async () => {
    await expect(verify(await sign(), 'other-nonce'.padEnd(43, 'y'))).rejects.toMatchObject({
      reason: 'nonce_mismatch',
    });
  });

  it('rejects a token without nonce', async () => {
    await expect(verify(await sign({}, { omit: ['nonce'] }))).rejects.toBeInstanceOf(
      GoogleOidcError,
    );
  });

  it('rejects an expired token', async () => {
    const expired = await sign({}, { expiresIn: '-5m' });
    await expect(verify(expired)).rejects.toMatchObject({ reason: 'invalid_id_token' });
  });

  it('rejects a token signed with a key that is not in the JWKS', async () => {
    await expect(verify(await sign({}, { key: attackerKey }))).rejects.toBeInstanceOf(
      GoogleOidcError,
    );
    await expect(verify(await sign({}, { kid: 'unknown' }))).rejects.toBeInstanceOf(
      GoogleOidcError,
    );
  });

  it('rejects unsigned and HMAC tokens (algorithm confusion)', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: '1',
        nonce: NONCE,
      }),
    ).toString('base64url');
    await expect(verify(`${header}.${body}.`)).rejects.toBeInstanceOf(GoogleOidcError);

    const hmac = await new SignJWT({
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      nonce: NONCE,
    })
      .setProtectedHeader({ alg: 'HS256', kid: 'google-1' })
      .setSubject('1')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('x'.repeat(32)));
    await expect(verify(hmac)).rejects.toBeInstanceOf(GoogleOidcError);
  });
});
