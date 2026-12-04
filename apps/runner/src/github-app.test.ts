import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createAppJwt,
  downloadRepoTarball,
  GithubAppError,
  mintInstallationToken,
  normalizePrivateKey,
  repoName,
} from './github-app.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const creds = { appId: '123456', privateKey: PEM };
const TOKEN = `ghs_${'A'.repeat(36)}`;
const SHA = 'e'.repeat(40);

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(handler: (call: Call) => Response): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = ((url: string | URL, init?: RequestInit) => {
    const call = { url: url.toString(), init: init ?? {} };
    calls.push(call);
    return Promise.resolve(handler(call));
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function header(init: RequestInit, name: string): string | undefined {
  return (init.headers as Record<string, string> | undefined)?.[name];
}

describe('createAppJwt', () => {
  it('signs an RS256 JWT for the App with a short life', () => {
    const now = 1_800_000_000;
    const jwt = createAppJwt(creds, now);
    const [h, p, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h ?? '', 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    expect(JSON.parse(Buffer.from(p ?? '', 'base64url').toString())).toEqual({
      iat: now - 60,
      exp: now + 540,
      iss: '123456',
    });
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${h ?? ''}.${p ?? ''}`);
    expect(verifier.verify(publicKey, Buffer.from(s ?? '', 'base64url'))).toBe(true);
  });

  it('accepts keys pasted with literal \\n', () => {
    expect(normalizePrivateKey(PEM.replace(/\n/g, '\\n'))).toBe(PEM);
    expect(() => createAppJwt({ ...creds, privateKey: PEM.replace(/\n/g, '\\n') })).not.toThrow();
  });
});

describe('mintInstallationToken', () => {
  it('asks for contents:read on that single repo of the given installation', async () => {
    const { fetchImpl, calls } = fakeFetch(
      () => new Response(JSON.stringify({ token: TOKEN, expires_at: 'x' }), { status: 201 }),
    );
    const token = await mintInstallationToken(creds, 98765, 'acme-corp/bookstore', { fetchImpl });
    expect(token).toBe(TOKEN);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe('https://api.github.com/app/installations/98765/access_tokens');
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('error');
    expect(JSON.parse(call?.init.body as string)).toEqual({
      repositories: ['bookstore'],
      permissions: { contents: 'read' },
    });
    expect(header(call?.init ?? {}, 'authorization')).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it('fails with only the HTTP status (no body echo) and validates its inputs', async () => {
    const { fetchImpl } = fakeFetch(
      () => new Response(`{"message":"Not Found ${TOKEN}"}`, { status: 404 }),
    );
    const err = await mintInstallationToken(creds, 1, 'acme/x', { fetchImpl }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(GithubAppError);
    expect((err as Error).message).toBe('github_app: token_status_404');
    await expect(mintInstallationToken(creds, 0, 'acme/x', { fetchImpl })).rejects.toThrow(
      /invalid_installation/,
    );
    await expect(mintInstallationToken(creds, 1, '../x', { fetchImpl })).rejects.toThrow(
      /invalid_repo/,
    );
    const bad = fakeFetch(() => new Response('{"nope":1}', { status: 201 }));
    await expect(
      mintInstallationToken(creds, 1, 'acme/x', { fetchImpl: bad.fetchImpl }),
    ).rejects.toThrow(/token_response/);
  });

  it('repoName keeps only the name part', () => {
    expect(repoName('acme/bookstore.api')).toBe('bookstore.api');
    expect(() => repoName('acme/bad/name')).toThrow(GithubAppError);
  });
});

describe('downloadRepoTarball', () => {
  it('follows the redirect only to codeload.github.com and without the token', async () => {
    const { fetchImpl, calls } = fakeFetch((call) =>
      call.url.startsWith('https://api.github.com/')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://codeload.github.com/acme/x/legacy.tar.gz/sha?token=t1' },
          })
        : new Response(Buffer.from('tarball-bytes')),
    );
    const buf = await downloadRepoTarball(TOKEN, 'acme/x', SHA, 1024, { fetchImpl });
    expect(buf.toString()).toBe('tarball-bytes');
    expect(calls[0]?.url).toBe(`https://api.github.com/repos/acme/x/tarball/${SHA}`);
    expect(calls[0]?.init.redirect).toBe('manual');
    expect(header(calls[0]?.init ?? {}, 'authorization')).toBe(`Bearer ${TOKEN}`);
    expect(calls[1]?.url).toContain('https://codeload.github.com/');
    expect(calls[1]?.init.headers).toBeUndefined();
    expect(calls[1]?.init.redirect).toBe('error');
  });

  it('refuses redirects to any other host or scheme', async () => {
    for (const location of [
      'https://evil.example/x.tgz',
      'http://codeload.github.com/x',
      'https://codeload.github.com.evil.example/x',
      'not a url',
    ]) {
      const { fetchImpl, calls } = fakeFetch(
        () => new Response(null, { status: 302, headers: { location } }),
      );
      await expect(downloadRepoTarball(TOKEN, 'acme/x', SHA, 1024, { fetchImpl })).rejects.toThrow(
        /tarball_redirect/,
      );
      expect(calls).toHaveLength(1);
    }
  });

  it('caps the size, maps HTTP errors and validates the sha', async () => {
    const big = fakeFetch(() => new Response(Buffer.alloc(2048)));
    await expect(
      downloadRepoTarball(TOKEN, 'acme/x', SHA, 1024, { fetchImpl: big.fetchImpl }),
    ).rejects.toThrow(/too_large/);
    const missing = fakeFetch(() => new Response('nope', { status: 404 }));
    await expect(
      downloadRepoTarball(TOKEN, 'acme/x', SHA, 1024, { fetchImpl: missing.fetchImpl }),
    ).rejects.toThrow(/tarball_status_404/);
    await expect(
      downloadRepoTarball(TOKEN, 'acme/x', 'main', 1024, { fetchImpl: missing.fetchImpl }),
    ).rejects.toThrow(/invalid_sha/);
  });
});
