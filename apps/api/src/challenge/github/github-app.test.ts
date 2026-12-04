import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createAppJwt, GITHUB_API, HttpGitHubGateway, parseAppPrivateKey } from './github-app.js';
import { candidateRepoName, GitHubError, resolveTemplateRepo } from './github.gateway.js';

// Llave RSA generada en el test (nunca una llave real).
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM_B64 = Buffer.from(
  privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  'utf8',
).toString('base64');

function decode(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: unknown;
}

function fakeFetch(routes: (req: Recorded) => Response) {
  const calls: Recorded[] = [];
  const fn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    const recorded: Recorded = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      method: init?.method ?? 'GET',
      authorization: headers.get('authorization') ?? '',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(recorded);
    expect(init?.redirect).toBe('error');
    return Promise.resolve(routes(recorded));
  };
  return { fetch: fn, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const tokenRoute = (req: Recorded): Response | null =>
  req.url.endsWith('/app/installations/42/access_tokens')
    ? json(201, { token: 'ghs_installation_token_1', expires_at: '2030-01-01T00:00:00Z' })
    : null;

describe('GitHub App JWT', () => {
  it('creates an RS256 JWT with iss = app id, backdated iat and exp under 10 minutes', () => {
    const now = 1_800_000_000;
    const jwt = createAppJwt('12345', parseAppPrivateKey(PEM_B64), now);
    const [header = '', payload = '', signature = ''] = jwt.split('.');
    expect(decode(header)).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claims = decode(payload);
    expect(claims).toEqual({ iss: '12345', iat: now - 60, exp: now + 540 });
    expect((claims.exp as number) - (claims.iat as number)).toBeLessThanOrEqual(600);
    const valid = verify(
      'RSA-SHA256',
      Buffer.from(`${header}.${payload}`),
      publicKey,
      Buffer.from(signature, 'base64url'),
    );
    expect(valid).toBe(true);
  });

  it('rejects a private key that is not a base64 PEM', () => {
    expect(() => parseAppPrivateKey(Buffer.from('not a key').toString('base64'))).toThrow();
  });
});

describe('HttpGitHubGateway', () => {
  function gateway(routes: (req: Recorded) => Response, now = () => Date.now()) {
    const fake = fakeFetch((req) => tokenRoute(req) ?? routes(req));
    const gw = new HttpGitHubGateway({
      appId: '12345',
      privateKey: PEM_B64,
      installationId: '42',
      org: 'hiremind-challenges',
      fetch: fake.fetch,
      now,
      retryDelayMs: 1,
    });
    return { gw, calls: fake.calls };
  }

  it('caches the installation token and only calls the fixed GitHub API base', async () => {
    const { gw, calls } = gateway((req) =>
      req.url.includes('/users/missing-user') ? json(404, {}) : json(200, { login: 'ana', id: 7 }),
    );
    expect(await gw.getUser('ana')).toEqual({ login: 'ana', id: 7 });
    expect(await gw.getUser('missing-user')).toBeNull();
    const tokenCalls = calls.filter((c) => c.url.endsWith('/access_tokens'));
    expect(tokenCalls).toHaveLength(1);
    // El token de instalación se pide con el JWT de la App; el resto, con el token.
    expect(tokenCalls[0]?.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    for (const call of calls) expect(call.url.startsWith(`${GITHUB_API}/`)).toBe(true);
    expect(calls.at(-1)?.authorization).toBe('Bearer ghs_installation_token_1');
  });

  it('refreshes the token five minutes before it expires', async () => {
    let now = new Date('2029-12-31T23:00:00Z').getTime();
    const { gw, calls } = gateway(
      () => json(200, { login: 'ana', id: 7 }),
      () => now,
    );
    await gw.getUser('ana');
    now = new Date('2029-12-31T23:56:00Z').getTime();
    await gw.getUser('ana');
    expect(calls.filter((c) => c.url.endsWith('/access_tokens'))).toHaveLength(2);
  });

  it('rejects invalid names before any request (no user input reaches the URL)', async () => {
    const { gw, calls } = gateway(() => json(200, {}));
    await expect(gw.getUser('../orgs/x')).rejects.toBeInstanceOf(GitHubError);
    await expect(
      gw.createRepoFromTemplate('https://evil.example/x', 'ch-x'),
    ).rejects.toBeInstanceOf(GitHubError);
    await expect(gw.putFile('a/b', '../secret', 'x', 'm')).rejects.toBeInstanceOf(GitHubError);
    expect(calls).toHaveLength(0);
  });

  it('creates the repo from the template and reuses it when it already exists', async () => {
    const repo = {
      full_name: 'hiremind-challenges/ch-x-1',
      html_url: 'https://github.com/hiremind-challenges/ch-x-1',
      default_branch: 'main',
    };
    // La primera consulta de commits responde 409 (repo vacío): debe esperar a la copia.
    let polls = 0;
    const first = gateway((req) => {
      if (req.url.endsWith('/generate')) return json(201, repo);
      if (req.url.includes('/commits?per_page=1')) {
        polls += 1;
        return polls === 1 ? json(409, { message: 'empty' }) : json(200, [{ sha: 'a'.repeat(40) }]);
      }
      return json(500, {});
    });
    expect(
      await first.gw.createRepoFromTemplate('hiremind-challenges/template-api', 'ch-x-1'),
    ).toEqual({ fullName: repo.full_name, htmlUrl: repo.html_url, defaultBranch: 'main' });
    expect(polls).toBe(2);
    const generate = first.calls.find((c) => c.url.endsWith('/generate'));
    expect(generate?.url).toBe(`${GITHUB_API}/repos/hiremind-challenges/template-api/generate`);
    expect(generate?.body).toEqual({
      owner: 'hiremind-challenges',
      name: 'ch-x-1',
      private: true,
      include_all_branches: false,
    });

    const retry = gateway((req) => {
      if (req.url.endsWith('/generate')) return json(422, { message: 'exists' });
      if (req.url.includes('/commits?per_page=1')) return json(200, [{ sha: 'b'.repeat(40) }]);
      return json(200, repo);
    });
    expect(
      (await retry.gw.createRepoFromTemplate('hiremind-challenges/template-api', 'ch-x-1'))
        .fullName,
    ).toBe(repo.full_name);
  });

  it('revokes write: cancels pending invitations and sets the permission to pull', async () => {
    const { gw, calls } = gateway((req) => {
      if (req.url.includes('/invitations?')) {
        return json(200, [
          { id: 5, invitee: { login: 'Ana' } },
          { id: 6, invitee: { login: 'someone-else' } },
        ]);
      }
      return new Response(null, { status: 204 });
    });
    await gw.setCollaboratorPermission('hiremind-challenges/ch-x-1', 'ana', 'pull');
    const actions = calls.filter((c) => !c.url.endsWith('/access_tokens'));
    expect(actions.map((c) => `${c.method} ${c.url.replace(GITHUB_API, '')}`)).toEqual([
      'GET /repos/hiremind-challenges/ch-x-1/invitations?per_page=100',
      'DELETE /repos/hiremind-challenges/ch-x-1/invitations/5',
      'PUT /repos/hiremind-challenges/ch-x-1/collaborators/ana',
    ]);
    expect(actions.at(-1)?.body).toEqual({ permission: 'pull' });
  });

  it('commits several files in one commit with the Git Data API (F4.5)', async () => {
    const head = 'a'.repeat(40);
    const baseTree = 'b'.repeat(40);
    const newTree = 'c'.repeat(40);
    const commit = 'd'.repeat(40);
    let refPolls = 0;
    const { gw, calls } = gateway((req) => {
      const path = req.url.replace(GITHUB_API, '');
      if (path === '/repos/hiremind-challenges/ch-x-1/git/ref/heads/main') {
        refPolls += 1;
        return refPolls === 1 ? json(409, {}) : json(200, { object: { sha: head } });
      }
      if (path === `/repos/hiremind-challenges/ch-x-1/git/commits/${head}`) {
        return json(200, { sha: head, tree: { sha: baseTree } });
      }
      if (path === '/repos/hiremind-challenges/ch-x-1/git/trees')
        return json(201, { sha: newTree });
      if (path === '/repos/hiremind-challenges/ch-x-1/git/commits')
        return json(201, { sha: commit });
      if (path === '/repos/hiremind-challenges/ch-x-1/git/refs/heads/main') {
        return json(200, { object: { sha: commit } });
      }
      return json(500, {});
    });
    const sha = await gw.commitFiles(
      'hiremind-challenges/ch-x-1',
      'main',
      [
        { path: 'src/app.ts', content: 'export {};' },
        { path: 'CHALLENGE.md', content: '# QA' },
      ],
      'docs: add the challenge',
    );
    expect(sha).toBe(commit);
    const actions = calls.filter((c) => !c.url.endsWith('/access_tokens'));
    expect(actions.map((c) => `${c.method} ${c.url.replace(GITHUB_API, '')}`)).toEqual([
      'GET /repos/hiremind-challenges/ch-x-1/git/ref/heads/main',
      'GET /repos/hiremind-challenges/ch-x-1/git/ref/heads/main',
      `GET /repos/hiremind-challenges/ch-x-1/git/commits/${head}`,
      'POST /repos/hiremind-challenges/ch-x-1/git/trees',
      'POST /repos/hiremind-challenges/ch-x-1/git/commits',
      'PATCH /repos/hiremind-challenges/ch-x-1/git/refs/heads/main',
    ]);
    expect(actions[3]?.body).toEqual({
      base_tree: baseTree,
      tree: [
        { path: 'src/app.ts', mode: '100644', type: 'blob', content: 'export {};' },
        { path: 'CHALLENGE.md', mode: '100644', type: 'blob', content: '# QA' },
      ],
    });
    expect(actions[4]?.body).toEqual({
      message: 'docs: add the challenge',
      tree: newTree,
      parents: [head],
    });
    expect(actions[5]?.body).toEqual({ sha: commit, force: false });
    await expect(
      gw.commitFiles('hiremind-challenges/ch-x-1', 'main', [{ path: '../x', content: '' }], 'm'),
    ).rejects.toBeInstanceOf(GitHubError);
    await expect(
      gw.commitFiles('hiremind-challenges/ch-x-1', '../main', [], 'm'),
    ).rejects.toBeInstanceOf(GitHubError);
  });

  it('maps errors to GitHubError without the response body', async () => {
    const { gw } = gateway(() => json(500, { message: 'internal secret detail' }));
    const error = await gw.getUser('ana').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitHubError);
    expect((error as GitHubError).retryable).toBe(true);
    expect((error as Error).message).not.toContain('secret');
  });
});

describe('template source and repo names', () => {
  it('resolves builtin templates through one function', () => {
    expect(resolveTemplateRepo({ templateSource: { kind: 'builtin', key: 'API' } }, 'org')).toBe(
      'org/template-api',
    );
    expect(
      resolveTemplateRepo({ templateSource: { kind: 'builtin', key: 'FULLSTACK' } }, 'org'),
    ).toBe('org/template-fullstack');
    expect(resolveTemplateRepo({ templateSource: { kind: 'builtin', key: 'QA' } }, 'org')).toBe(
      'org/template-qa',
    );
    // PRODUCT es un entregable en la plataforma: no tiene repo plantilla.
    expect(() =>
      resolveTemplateRepo({ templateSource: { kind: 'builtin', key: 'PRODUCT' } }, 'org'),
    ).toThrow(GitHubError);
    expect(() =>
      resolveTemplateRepo({ templateSource: { kind: 'org_repo', fullName: 'a/b' } }, 'org'),
    ).toThrow();
  });

  it('names candidate repos from the job, never from the candidate', () => {
    const name = candidateRepoName('Señor Backend Engineer (Node.js) / Ñandú');
    expect(name).toMatch(/^ch-senor-backend-engineer-n-[0-9a-f]{10}$/);
    expect(candidateRepoName('!!!')).toMatch(/^ch-[0-9a-f]{10}$/);
  });
});

describe('HttpGitHubGateway · F4.6 per-installation tokens and tarballs', () => {
  interface Seen {
    url: string;
    authorization: string;
    redirect: RequestInit['redirect'];
  }

  function setup(tarball: (url: URL) => Response) {
    const seen: Seen[] = [];
    const fetchFn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      seen.push({
        url,
        authorization: headers.get('authorization') ?? '',
        redirect: init?.redirect,
      });
      const match = /\/app\/installations\/(\d+)\/access_tokens$/.exec(url);
      if (match !== null) {
        return Promise.resolve(
          json(201, { token: `ghs_token_${match[1] ?? ''}`, expires_at: '2030-01-01T00:00:00Z' }),
        );
      }
      return Promise.resolve(tarball(new URL(url)));
    };
    const gw = new HttpGitHubGateway({
      appId: '12345',
      privateKey: PEM_B64,
      installationId: '42',
      org: 'hiremind-challenges',
      fetch: fetchFn,
      retryDelayMs: 1,
    });
    return { gw, seen };
  }

  const SHA = 'b'.repeat(40);
  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

  it('uses the token of the company installation and follows only codeload redirects without it', async () => {
    const body = Buffer.from('gzip-bytes');
    const { gw, seen } = setup((url) =>
      url.hostname === 'api.github.com'
        ? redirect(`https://codeload.github.com/acme/api/legacy.tar.gz/${SHA}?token=x`)
        : new Response(body, { status: 200 }),
    );
    const company = gw.forInstallation(777, 'acme');
    expect(company.installationId).toBe(777);
    expect(company.org).toBe('acme');
    expect(gw.installationId).toBeNull();
    const data = await company.downloadTarball('acme/api', SHA, 1_000);
    expect(data.equals(body)).toBe(true);
    expect(seen.map((s) => new URL(s.url).pathname)).toEqual([
      '/app/installations/777/access_tokens',
      `/repos/acme/api/tarball/${SHA}`,
      `/acme/api/legacy.tar.gz/${SHA}`,
    ]);
    expect(seen[1]?.authorization).toBe('Bearer ghs_token_777');
    expect(seen[1]?.redirect).toBe('manual');
    // El token nunca viaja al host de descarga.
    expect(seen[2]?.authorization).toBe('');
    expect(seen[2]?.redirect).toBe('error');
  });

  it.each([
    ['another host', 'https://evil.example.com/x.tar.gz'],
    ['plain http', 'http://codeload.github.com/x.tar.gz'],
    ['a custom port', 'https://codeload.github.com:8443/x.tar.gz'],
    ['a broken location', '::not a url::'],
  ])('refuses a redirect to %s', async (_label, location) => {
    const { gw, seen } = setup(() => redirect(location));
    await expect(
      gw.forInstallation(5, 'acme').downloadTarball('acme/api', SHA, 1_000),
    ).rejects.toThrow(GitHubError);
    expect(seen).toHaveLength(2);
  });

  it('caps the download by declared and streamed size', async () => {
    const big = Buffer.alloc(5_000, 1);
    const declared = setup((url) =>
      url.hostname === 'api.github.com'
        ? redirect('https://codeload.github.com/a/b.tar.gz')
        : new Response(big, { status: 200, headers: { 'content-length': '5000' } }),
    );
    await expect(
      declared.gw.forInstallation(5, 'acme').downloadTarball('acme/api', SHA, 1_000),
    ).rejects.toMatchObject({ reason: 'tarball_too_large' });

    const streamed = setup((url) =>
      url.hostname === 'api.github.com'
        ? redirect('https://codeload.github.com/a/b.tar.gz')
        : new Response(
            new ReadableStream({
              start(controller) {
                for (let i = 0; i < 5; i += 1) controller.enqueue(new Uint8Array(400));
                controller.close();
              },
            }),
            { status: 200 },
          ),
    );
    await expect(
      streamed.gw.forInstallation(5, 'acme').downloadTarball('acme/api', SHA, 1_000),
    ).rejects.toMatchObject({ reason: 'tarball_too_large' });
  });

  it('rejects invalid installation ids and owners', () => {
    const { gw } = setup(() => json(200, {}));
    expect(() => gw.forInstallation(0, 'acme')).toThrow(GitHubError);
    expect(() => gw.forInstallation(1.5, 'acme')).toThrow(GitHubError);
    expect(() => gw.forInstallation(5, 'evil/../x')).toThrow();
  });
});
