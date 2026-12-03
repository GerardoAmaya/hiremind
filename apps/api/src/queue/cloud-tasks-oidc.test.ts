import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyCloudTasksToken } from './cloud-tasks-oidc.js';

const AUDIENCE = 'https://hiremind-api-test.a.run.app';
const SA = 'cloud-tasks@hiremind-test.iam.gserviceaccount.com';

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

describe('verifyCloudTasksToken (local JWKS)', () => {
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

  function sign(
    overrides: JWTPayload = {},
    options: { key?: Key; expiresIn?: string | number } = {},
  ): Promise<string> {
    return new SignJWT({
      iss: 'https://accounts.google.com',
      aud: AUDIENCE,
      sub: '1234567890',
      email: SA,
      email_verified: true,
      ...overrides,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-1' })
      .setIssuedAt()
      .setExpirationTime(options.expiresIn ?? '5m')
      .sign(options.key ?? googleKey);
  }

  const verify = (token: string) =>
    verifyCloudTasksToken(token, { audience: AUDIENCE, serviceAccountEmail: SA, jwks });

  it('accepts a token from Google for our audience and service account', async () => {
    await expect(verify(await sign())).resolves.toBe(true);
  });

  it('rejects other audiences, issuers, accounts and unverified emails', async () => {
    for (const overrides of [
      { aud: 'https://evil.example.com' },
      { iss: 'https://evil.example.com' },
      { email: 'someone-else@hiremind-test.iam.gserviceaccount.com' },
      { email_verified: false },
      { email_verified: 'true' },
      { email: undefined },
    ]) {
      await expect(verify(await sign(overrides))).resolves.toBe(false);
    }
  });

  it('rejects expired tokens, foreign signatures and garbage', async () => {
    await expect(
      verify(await sign({}, { expiresIn: Math.floor(Date.now() / 1000) - 120 })),
    ).resolves.toBe(false);
    await expect(verify(await sign({}, { key: attackerKey }))).resolves.toBe(false);
    await expect(verify('not.a.jwt')).resolves.toBe(false);
    await expect(verify('x'.repeat(5000))).resolves.toBe(false);
  });
});
