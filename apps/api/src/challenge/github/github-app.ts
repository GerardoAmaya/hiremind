import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import type { ReadableStreamDefaultReader, ReadableStreamReadResult } from 'node:stream/web';
import { z } from 'zod';
import {
  assertBranch,
  assertRepoFullName,
  assertSha,
  assertSnapshotPath,
  assertRepoName,
  assertRepoPath,
  assertUsername,
  assertWorkflowFile,
  type CompareFile,
  type CreatedRepo,
  GitHubError,
  GitHubGateway,
  type GitHubUser,
  type InstallationRepo,
  type PullRequestRef,
  type ReviewCommentInput,
  type SnapshotFile,
  type TreeStats,
} from './github.gateway.js';

/** Base fija de la API de GitHub: nunca se arma una URL con datos del usuario (anti-SSRF). */
export const GITHUB_API = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const REQUEST_TIMEOUT_MS = 15_000;
/** GitHub acepta JWT de la App de hasta 10 min; se emite por 9 y con 60 s de margen de reloj. */
const JWT_TTL_SECONDS = 9 * 60;
const JWT_CLOCK_SKEW_SECONDS = 60;
/** El token de instalación dura 1 h: se renueva 5 min antes. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

/** Lee la llave privada de la App (PEM en base64, como viene del .env / Secret Manager). */
export function parseAppPrivateKey(base64Pem: string): KeyObject {
  const pem = Buffer.from(base64Pem.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (!pem.includes('-----BEGIN') || !pem.includes('PRIVATE KEY-----')) {
    throw new Error('GITHUB_APP_PRIVATE_KEY is not a base64-encoded PEM private key');
  }
  return createPrivateKey(pem);
}

/** JWT RS256 de la GitHub App (iss = App ID), firmado con node:crypto. */
export function createAppJwt(
  appId: string,
  privateKey: KeyObject,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      iat: nowSeconds - JWT_CLOCK_SKEW_SECONDS,
      exp: nowSeconds + JWT_TTL_SECONDS,
      iss: appId,
    }),
  );
  const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey);
  return `${header}.${payload}.${base64url(signature)}`;
}

const tokenSchema = z.object({ token: z.string().min(10).max(500), expires_at: z.iso.datetime() });
const userSchema = z.object({ login: z.string().max(39), id: z.number().int().positive() });
const repoSchema = z.object({
  full_name: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
  html_url: z.url({ protocol: /^https$/ }),
  default_branch: z.string().min(1).max(255).nullish(),
  id: z.number().int().positive().optional(),
});
const contentSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) });
const putFileSchema = z.object({ commit: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }) });
const shaSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) });
const refSchema = z.object({ object: shaSchema });
const gitCommitSchema = z.object({ tree: shaSchema });
const invitationsSchema = z
  .array(z.object({ id: z.number().int(), invitee: z.object({ login: z.string() }).nullable() }))
  .max(100);

// F5: respuestas de compare, contenido, PRs y reviews (lista blanca de lo que se usa).
const compareSchema = z.object({
  files: z
    .array(
      z.object({
        filename: z.string().min(1).max(1000),
        previous_filename: z.string().max(1000).nullish(),
        status: z.enum([
          'added',
          'modified',
          'removed',
          'renamed',
          'copied',
          'changed',
          'unchanged',
        ]),
        additions: z.number().int().nonnegative(),
        deletions: z.number().int().nonnegative(),
        patch: z.string().nullish(),
      }),
    )
    .max(300)
    .default([]),
});
const fileContentSchema = z.object({
  type: z.literal('file'),
  encoding: z.literal('base64'),
  size: z.number().int().nonnegative(),
  content: z.string(),
});
const pullSchema = z.object({
  number: z.number().int().positive(),
  html_url: z.url({ protocol: /^https$/ }),
});
const reviewSchema = z.object({ id: z.number().int().positive() });

// F4.6: repos de la instalación, árboles y repos creados.
const installationRepoSchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
  private: z.boolean(),
  default_branch: z.string().min(1).max(255).nullish(),
});
const installationReposSchema = z.object({
  total_count: z.number().int().nonnegative(),
  repositories: z.array(installationRepoSchema).max(100),
});
const treeSchema = z.object({
  truncated: z.boolean(),
  tree: z
    .array(
      z.object({
        type: z.string().max(20),
        size: z.number().int().nonnegative().optional(),
        path: z.string().max(4096).optional(),
        mode: z.string().max(10).optional(),
      }),
    )
    .max(200_000),
});
const createdRepoSchema = repoSchema.extend({ id: z.number().int().positive() });
/** Host al que GitHub redirige la descarga de tarballs (única redirección que se sigue). */
const CODELOAD_HOST = 'codeload.github.com';
/** Tope de una tanda de entradas de árbol con contenido en línea (bytes del contenido). */
const TREE_CHUNK_BYTES = 2 * 1024 * 1024;
const TREE_CHUNK_ENTRIES = 300;

function toInstallationRepo(r: z.infer<typeof installationRepoSchema>): InstallationRepo {
  return {
    id: r.id,
    fullName: r.full_name,
    private: r.private,
    defaultBranch: r.default_branch ?? 'main',
  };
}

/** ¿Texto UTF-8 sin NUL? (va en línea en el árbol; si no, como blob en base64). */
function isPlainText(content: Buffer): boolean {
  if (content.includes(0)) return false;
  return Buffer.from(content.toString('utf8'), 'utf8').equals(content);
}

/** Estado compartido entre la instancia por defecto y las de otras instalaciones (F4.6). */
interface SharedAppState {
  key: KeyObject;
  /** Token por instalación (se renueva 5 min antes de vencer). */
  tokens: Map<string, { value: string; refreshAt: number }>;
}
/** Tope de un archivo leído con getFileContent (BUGS.md y similares). */
const FILE_CONTENT_MAX_BYTES = 256 * 1024;

export interface HttpGitHubGatewayConfig {
  appId: string;
  /** PEM en base64. */
  privateKey: string;
  installationId: string;
  org: string;
  /** Inyectables para tests (sin red). */
  fetch?: typeof fetch;
  now?: () => number;
  /** Espera entre reintentos mientras GitHub termina de crear un repo desde plantilla. */
  retryDelayMs?: number;
}

interface CallOptions {
  /** Estados que no son error y se devuelven tal cual (p. ej. 404 = no existe). */
  accept?: readonly number[];
  auth?: 'installation' | 'app';
}

/** GitHub App real: JWT RS256 -> token de instalación (en caché) -> API REST v3. */
export class HttpGitHubGateway extends GitHubGateway {
  readonly isReal = true;
  readonly org: string;
  readonly installationId: number | null;
  private readonly key: KeyObject;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly retryDelayMs: number;
  private readonly shared: SharedAppState;

  constructor(
    private readonly config: HttpGitHubGatewayConfig,
    shared?: SharedAppState,
    scoped = false,
  ) {
    super();
    this.org = config.org;
    if (!/^\d{1,16}$/.test(config.installationId)) throw new Error('Invalid installation id');
    this.shared = shared ?? { key: parseAppPrivateKey(config.privateKey), tokens: new Map() };
    this.key = this.shared.key;
    this.fetchFn = config.fetch ?? fetch;
    this.now = config.now ?? Date.now;
    this.retryDelayMs = config.retryDelayMs ?? 1_500;
    this.installationId = scoped ? Number(config.installationId) : null;
  }

  forInstallation(installationId: number, owner: string): GitHubGateway {
    if (!Number.isSafeInteger(installationId) || installationId <= 0) {
      throw new GitHubError('invalid_installation', false);
    }
    assertUsername(owner);
    return new HttpGitHubGateway(
      { ...this.config, installationId: String(installationId), org: owner },
      this.shared,
      true,
    );
  }

  async getUser(username: string): Promise<GitHubUser | null> {
    assertUsername(username);
    const res = await this.call('GET', `/users/${encodeURIComponent(username)}`, undefined, {
      accept: [404],
    });
    if (res.status === 404) return null;
    const parsed = userSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('user_response_invalid', false);
    return parsed.data;
  }

  async createRepoFromTemplate(
    templateRepo: string,
    name: string,
    isPrivate = true,
  ): Promise<CreatedRepo> {
    assertRepoFullName(templateRepo);
    assertRepoName(name);
    const res = await this.call(
      'POST',
      `/repos/${repoPath(templateRepo)}/generate`,
      { owner: this.org, name, private: isPrivate, include_all_branches: false },
      { accept: [422] },
    );
    // 422: ya existe (reintento de un inicio a medias). Se reutiliza el repo existente.
    const repo =
      res.status === 422
        ? await this.call('GET', `/repos/${repoPath(`${this.org}/${name}`)}`)
        : res;
    const parsed = repoSchema.safeParse(await repo.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('repo_response_invalid', false);
    // GitHub copia la plantilla de forma asíncrona. Si se escribe antes (p. ej. CHALLENGE.md), el
    // "Initial commit" de la plantilla llega después y reemplaza el árbol: hay que esperar a que
    // la rama tenga su primer commit.
    await this.waitForFirstCommit(parsed.data.full_name);
    return {
      fullName: parsed.data.full_name,
      htmlUrl: parsed.data.html_url,
      defaultBranch: parsed.data.default_branch ?? 'main',
      ...(parsed.data.id === undefined ? {} : { id: parsed.data.id }),
    };
  }

  private async waitForFirstCommit(repo: string): Promise<void> {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const res = await this.call('GET', `/repos/${repoPath(repo)}/commits?per_page=1`, undefined, {
        accept: [404, 409],
      });
      // 409: repo vacío; 404: aún no visible. 200 con al menos un commit: la copia terminó.
      if (res.status === 200) {
        const commits: unknown = await res.json().catch(() => null);
        if (Array.isArray(commits) && commits.length > 0) return;
      }
      await delay(this.retryDelayMs * Math.min(attempt, 4));
    }
    throw new GitHubError('repo_not_ready', true);
  }

  async putFile(repo: string, path: string, content: string, message: string): Promise<string> {
    assertRepoFullName(repo);
    assertRepoPath(path);
    const url = `/repos/${repoPath(repo)}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
    const body = {
      message: message.slice(0, 200),
      content: Buffer.from(content).toString('base64'),
    };
    // Un repo recién generado desde plantilla tarda unos segundos en tener su primer commit.
    for (let attempt = 1; ; attempt += 1) {
      const res = await this.call('PUT', url, body, { accept: [404, 409, 422] });
      if (res.status === 422) {
        // Ya existe: hace falta el SHA del blob actual para reemplazarlo.
        const current = await this.call('GET', url);
        const sha = contentSchema.safeParse(await current.json().catch(() => null));
        if (!sha.success) throw new GitHubError('content_response_invalid', false);
        const replaced = await this.call('PUT', url, { ...body, sha: sha.data.sha });
        return commitSha(replaced);
      }
      if (res.status === 404 || res.status === 409) {
        if (attempt >= 5) throw new GitHubError('repo_not_ready', true);
        await delay(this.retryDelayMs * attempt);
        continue;
      }
      return commitSha(res);
    }
  }

  /**
   * Varios archivos en un solo commit con la API de Git Data: ref -> commit -> árbol nuevo con
   * contenido en línea sobre el árbol base -> commit -> mover el ref. Así ningún commit intermedio
   * de la App queda como push del candidato.
   */
  async commitFiles(
    repo: string,
    branch: string,
    files: readonly { path: string; content: string }[],
    message: string,
  ): Promise<string> {
    assertRepoFullName(repo);
    assertBranch(branch);
    for (const file of files) assertRepoPath(file.path);
    const base = `/repos/${repoPath(repo)}/git`;
    const ref = `heads/${branch.split('/').map(encodeURIComponent).join('/')}`;
    let head: string | undefined;
    // Un repo recién generado desde plantilla tarda unos segundos en tener su primer commit.
    for (let attempt = 1; head === undefined; attempt += 1) {
      const res = await this.call('GET', `${base}/ref/${ref}`, undefined, { accept: [404, 409] });
      if (res.status === 200) {
        const parsed = refSchema.safeParse(await res.json().catch(() => null));
        if (!parsed.success) throw new GitHubError('ref_response_invalid', false);
        head = parsed.data.object.sha;
      } else {
        if (attempt >= 5) throw new GitHubError('repo_not_ready', true);
        await delay(this.retryDelayMs * attempt);
      }
    }
    const commit = gitCommitSchema.safeParse(
      await (await this.call('GET', `${base}/commits/${head}`)).json().catch(() => null),
    );
    if (!commit.success) throw new GitHubError('commit_response_invalid', false);
    const tree = shaSchema.safeParse(
      await (
        await this.call('POST', `${base}/trees`, {
          base_tree: commit.data.tree.sha,
          tree: files.map((f) => ({
            path: f.path,
            mode: '100644',
            type: 'blob',
            content: f.content,
          })),
        })
      )
        .json()
        .catch(() => null),
    );
    if (!tree.success) throw new GitHubError('tree_response_invalid', false);
    const created = shaSchema.safeParse(
      await (
        await this.call('POST', `${base}/commits`, {
          message: message.slice(0, 200),
          tree: tree.data.sha,
          parents: [head],
        })
      )
        .json()
        .catch(() => null),
    );
    if (!created.success) throw new GitHubError('commit_response_invalid', false);
    await this.call('PATCH', `${base}/refs/${ref}`, { sha: created.data.sha, force: false });
    return created.data.sha;
  }

  async addCollaborator(repo: string, username: string, permission: 'push'): Promise<void> {
    assertRepoFullName(repo);
    assertUsername(username);
    await this.call(
      'PUT',
      `/repos/${repoPath(repo)}/collaborators/${encodeURIComponent(username)}`,
      { permission },
    );
  }

  async setCollaboratorPermission(
    repo: string,
    username: string,
    permission: 'pull',
  ): Promise<void> {
    assertRepoFullName(repo);
    assertUsername(username);
    // Una invitación pendiente con push se cancela: si no, aceptarla tarde daría escritura.
    const res = await this.call('GET', `/repos/${repoPath(repo)}/invitations?per_page=100`);
    const invitations = invitationsSchema.safeParse(await res.json().catch(() => null));
    if (!invitations.success) throw new GitHubError('invitations_response_invalid', false);
    for (const invitation of invitations.data) {
      if (invitation.invitee?.login.toLowerCase() !== username.toLowerCase()) continue;
      await this.call(
        'DELETE',
        `/repos/${repoPath(repo)}/invitations/${String(invitation.id)}`,
        undefined,
        { accept: [404] },
      );
    }
    await this.call(
      'PUT',
      `/repos/${repoPath(repo)}/collaborators/${encodeURIComponent(username)}`,
      { permission },
    );
  }

  async dispatchWorkflow(
    repo: string,
    workflow: string,
    inputs: Record<string, string>,
  ): Promise<void> {
    assertRepoFullName(repo);
    assertWorkflowFile(workflow);
    await this.call(
      'POST',
      `/repos/${repoPath(repo)}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
      { ref: 'main', inputs },
    );
  }

  async compareCommits(repo: string, base: string, head: string): Promise<CompareFile[]> {
    assertRepoFullName(repo);
    assertSha(base);
    assertSha(head);
    const res = await this.call('GET', `/repos/${repoPath(repo)}/compare/${base}...${head}`);
    const parsed = compareSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('compare_response_invalid', false);
    return parsed.data.files.map((f) => ({
      filename: f.filename,
      previousFilename: f.previous_filename ?? null,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch ?? null,
    }));
  }

  async getFileContent(repo: string, path: string, ref: string): Promise<string | null> {
    assertRepoFullName(repo);
    assertRepoPath(path);
    assertSha(ref);
    const url = `/repos/${repoPath(repo)}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`;
    const res = await this.call('GET', url, undefined, { accept: [404] });
    if (res.status === 404) return null;
    const parsed = fileContentSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success || parsed.data.size > FILE_CONTENT_MAX_BYTES) return null;
    return Buffer.from(parsed.data.content.replace(/\s+/g, ''), 'base64').toString('utf8');
  }

  async ensureBranch(repo: string, branch: string, sha: string): Promise<void> {
    assertRepoFullName(repo);
    assertBranch(branch);
    assertSha(sha);
    const base = `/repos/${repoPath(repo)}/git`;
    const res = await this.call(
      'POST',
      `${base}/refs`,
      { ref: `refs/heads/${branch}`, sha },
      { accept: [422] },
    );
    if (res.status !== 422) return;
    // Ya existe (reintento): se mueve al SHA pedido. Solo ramas propias de HireMind.
    const ref = `heads/${branch.split('/').map(encodeURIComponent).join('/')}`;
    await this.call('PATCH', `${base}/refs/${ref}`, { sha, force: true });
  }

  async protectBranch(repo: string, branch: string): Promise<void> {
    assertRepoFullName(repo);
    assertBranch(branch);
    const ref = branch.split('/').map(encodeURIComponent).join('/');
    await this.call('PUT', `/repos/${repoPath(repo)}/branches/${ref}/protection`, {
      required_status_checks: null,
      enforce_admins: false,
      required_pull_request_reviews: { required_approving_review_count: 0 },
      restrictions: null,
      allow_force_pushes: false,
      allow_deletions: false,
    });
  }

  async findOrCreatePullRequest(
    repo: string,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<PullRequestRef> {
    assertRepoFullName(repo);
    assertBranch(input.head);
    assertBranch(input.base);
    const owner = repo.split('/')[0] ?? '';
    const query = new URLSearchParams({
      head: `${owner}:${input.head}`,
      base: input.base,
      state: 'all',
      per_page: '5',
    });
    const list = await this.call('GET', `/repos/${repoPath(repo)}/pulls?${query.toString()}`);
    const existing = z
      .array(pullSchema)
      .max(100)
      .safeParse(await list.json().catch(() => null));
    if (!existing.success) throw new GitHubError('pulls_response_invalid', false);
    const found = existing.data[0];
    if (found !== undefined) return { number: found.number, htmlUrl: found.html_url };
    const created = pullSchema.safeParse(
      await (
        await this.call('POST', `/repos/${repoPath(repo)}/pulls`, {
          title: input.title.slice(0, 200),
          head: input.head,
          base: input.base,
          body: input.body.slice(0, 20_000),
          maintainer_can_modify: false,
        })
      )
        .json()
        .catch(() => null),
    );
    if (!created.success) throw new GitHubError('pull_response_invalid', false);
    return { number: created.data.number, htmlUrl: created.data.html_url };
  }

  async createReview(
    repo: string,
    pullNumber: number,
    input: { commitId: string; body: string; comments: readonly ReviewCommentInput[] },
  ): Promise<{ id: number }> {
    assertRepoFullName(repo);
    assertSha(input.commitId);
    if (!Number.isInteger(pullNumber) || pullNumber <= 0)
      throw new GitHubError('invalid_pull', false);
    for (const c of input.comments) assertRepoPath(c.path);
    const res = await this.call(
      'POST',
      `/repos/${repoPath(repo)}/pulls/${String(pullNumber)}/reviews`,
      {
        commit_id: input.commitId,
        body: input.body.slice(0, 20_000),
        event: 'COMMENT',
        comments: input.comments.slice(0, 50).map((c) => ({
          path: c.path,
          line: c.line,
          side: 'RIGHT',
          body: c.body.slice(0, 8_000),
        })),
      },
    );
    const parsed = reviewSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('review_response_invalid', false);
    return { id: parsed.data.id };
  }

  // ---------- F4.6: repo base propio de la empresa ----------

  async listInstallationRepos(
    page: number,
    perPage: number,
  ): Promise<{ repos: InstallationRepo[]; hasMore: boolean }> {
    if (!Number.isInteger(page) || page < 1 || page > 100) {
      throw new GitHubError('invalid_page', false);
    }
    const size = Math.min(Math.max(Math.trunc(perPage), 1), 100);
    const res = await this.call(
      'GET',
      `/installation/repositories?per_page=${String(size)}&page=${String(page)}`,
    );
    const parsed = installationReposSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('repos_response_invalid', false);
    return {
      repos: parsed.data.repositories.map(toInstallationRepo),
      hasMore: page * size < parsed.data.total_count,
    };
  }

  async getRepoById(repoId: number): Promise<InstallationRepo | null> {
    if (!Number.isSafeInteger(repoId) || repoId <= 0) throw new GitHubError('invalid_repo', false);
    const res = await this.call('GET', `/repositories/${String(repoId)}`, undefined, {
      accept: [403, 404],
    });
    if (res.status === 404 || res.status === 403) return null;
    const parsed = installationRepoSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('repo_response_invalid', false);
    return toInstallationRepo(parsed.data);
  }

  async getBranchHead(repo: string, branch: string): Promise<string> {
    assertRepoFullName(repo);
    assertBranch(branch);
    const ref = `heads/${branch.split('/').map(encodeURIComponent).join('/')}`;
    const res = await this.call('GET', `/repos/${repoPath(repo)}/git/ref/${ref}`);
    const parsed = refSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('ref_response_invalid', false);
    return parsed.data.object.sha;
  }

  async getTreeStats(repo: string, sha: string, dirs: readonly string[] = []): Promise<TreeStats> {
    assertRepoFullName(repo);
    assertSha(sha);
    for (const dir of dirs) assertRepoPath(dir);
    const res = await this.call('GET', `/repos/${repoPath(repo)}/git/trees/${sha}?recursive=1`);
    const parsed = treeSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('tree_response_invalid', false);
    let files = 0;
    let bytes = 0;
    const dirFiles: Record<string, number> = Object.fromEntries(dirs.map((d) => [d, 0]));
    for (const entry of parsed.data.tree) {
      if (entry.type !== 'blob') continue;
      files += 1;
      bytes += entry.size ?? 0;
      // 120000 = symlink: el runner nunca los materializa, no cuentan como test.
      if (entry.mode === '120000' || entry.path === undefined) continue;
      for (const dir of dirs) {
        if (entry.path.startsWith(`${dir}/`)) dirFiles[dir] = (dirFiles[dir] ?? 0) + 1;
      }
    }
    return {
      files,
      bytes,
      truncated: parsed.data.truncated,
      ...(dirs.length === 0 ? {} : { dirFiles }),
    };
  }

  /**
   * GitHub responde 302 a codeload.github.com con un token temporal en la URL: solo se sigue esa
   * redirección (host fijo, https) y sin la cabecera Authorization. El cuerpo se lee en stream y se
   * corta al pasar `maxBytes`.
   */
  async downloadTarball(repo: string, sha: string, maxBytes: number): Promise<Buffer> {
    assertRepoFullName(repo);
    assertSha(sha);
    const token = await this.installationToken();
    let first: Response;
    try {
      first = await this.fetchFn(`${GITHUB_API}/repos/${repoPath(repo)}/tarball/${sha}`, {
        method: 'GET',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': 'hiremind-api',
          'x-github-api-version': API_VERSION,
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new GitHubError('request_failed', true);
    }
    if (first.status !== 302) {
      throw new GitHubError(`status_${String(first.status)}`, first.status >= 500);
    }
    let target: URL;
    try {
      target = new URL(first.headers.get('location') ?? '');
    } catch {
      throw new GitHubError('tarball_redirect_invalid', false);
    }
    if (target.protocol !== 'https:' || target.hostname !== CODELOAD_HOST || target.port !== '') {
      throw new GitHubError('tarball_redirect_invalid', false);
    }
    let res: Response;
    try {
      res = await this.fetchFn(target.toString(), {
        method: 'GET',
        headers: { 'user-agent': 'hiremind-api' },
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new GitHubError('request_failed', true);
    }
    if (!res.ok || res.body === null) {
      throw new GitHubError(`status_${String(res.status)}`, res.status >= 500);
    }
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > maxBytes) throw new GitHubError('tarball_too_large', false);
    const chunks: Buffer[] = [];
    let total = 0;
    // El tipo global del stream de fetch no se resuelve en el lint: se fija al de node:stream/web.
    const reader = res.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    for (;;) {
      const { done, value }: ReadableStreamReadResult<Uint8Array> = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new GitHubError('tarball_too_large', false);
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  }

  async createRepo(name: string): Promise<CreatedRepo> {
    assertRepoName(name);
    const res = await this.call(
      'POST',
      `/orgs/${encodeURIComponent(this.org)}/repos`,
      // Commit inicial: la API de Git Data no funciona sobre un repo vacío.
      { name, private: true, auto_init: true, has_issues: false, has_wiki: false },
      { accept: [422] },
    );
    // 422: ya existe (reintento de un inicio a medias). Se reutiliza el repo existente.
    const repo =
      res.status === 422
        ? await this.call('GET', `/repos/${repoPath(`${this.org}/${name}`)}`)
        : res;
    const parsed = createdRepoSchema.safeParse(await repo.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('repo_response_invalid', false);
    await this.waitForFirstCommit(parsed.data.full_name);
    return {
      id: parsed.data.id,
      fullName: parsed.data.full_name,
      htmlUrl: parsed.data.html_url,
      defaultBranch: parsed.data.default_branch ?? 'main',
    };
  }

  /**
   * Un solo commit raíz con el snapshot: árbol armado por tandas (texto en línea, binarios como
   * blob en base64), commit sin padres y la rama movida con force. Sin historial de la empresa.
   */
  async pushSnapshot(
    repo: string,
    branch: string,
    files: readonly SnapshotFile[],
    message: string,
  ): Promise<string> {
    assertRepoFullName(repo);
    assertBranch(branch);
    for (const file of files) assertSnapshotPath(file.path);
    const base = `/repos/${repoPath(repo)}/git`;
    let treeSha: string | undefined;
    let chunk: object[] = [];
    let chunkBytes = 0;
    const flush = async (): Promise<void> => {
      if (chunk.length === 0) return;
      const created = shaSchema.safeParse(
        await (
          await this.call('POST', `${base}/trees`, {
            ...(treeSha === undefined ? {} : { base_tree: treeSha }),
            tree: chunk,
          })
        )
          .json()
          .catch(() => null),
      );
      if (!created.success) throw new GitHubError('tree_response_invalid', false);
      treeSha = created.data.sha;
      chunk = [];
      chunkBytes = 0;
    };
    for (const file of files) {
      const mode = file.executable ? '100755' : '100644';
      if (isPlainText(file.content)) {
        chunk.push({ path: file.path, mode, type: 'blob', content: file.content.toString('utf8') });
      } else {
        const blob = shaSchema.safeParse(
          await (
            await this.call('POST', `${base}/blobs`, {
              content: file.content.toString('base64'),
              encoding: 'base64',
            })
          )
            .json()
            .catch(() => null),
        );
        if (!blob.success) throw new GitHubError('blob_response_invalid', false);
        chunk.push({ path: file.path, mode, type: 'blob', sha: blob.data.sha });
      }
      chunkBytes += file.content.length;
      if (chunk.length >= TREE_CHUNK_ENTRIES || chunkBytes >= TREE_CHUNK_BYTES) await flush();
    }
    await flush();
    if (treeSha === undefined) throw new GitHubError('empty_snapshot', false);
    const commit = shaSchema.safeParse(
      await (
        await this.call('POST', `${base}/commits`, {
          message: message.slice(0, 200),
          tree: treeSha,
          parents: [],
        })
      )
        .json()
        .catch(() => null),
    );
    if (!commit.success) throw new GitHubError('commit_response_invalid', false);
    const ref = `heads/${branch.split('/').map(encodeURIComponent).join('/')}`;
    await this.call('PATCH', `${base}/refs/${ref}`, { sha: commit.data.sha, force: true });
    return commit.data.sha;
  }

  /** Token de instalación con caché por instalación (se renueva 5 min antes de vencer). */
  async installationToken(): Promise<string> {
    const cached = this.shared.tokens.get(this.config.installationId);
    if (cached !== undefined && cached.refreshAt > this.now()) return cached.value;
    const res = await this.call(
      'POST',
      `/app/installations/${this.config.installationId}/access_tokens`,
      undefined,
      { auth: 'app' },
    );
    const parsed = tokenSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GitHubError('token_response_invalid', false);
    const token = {
      value: parsed.data.token,
      refreshAt: new Date(parsed.data.expires_at).getTime() - TOKEN_REFRESH_MARGIN_MS,
    };
    // Caché acotada: una entrada por instalación activa (las vencidas se descartan al crecer).
    if (this.shared.tokens.size > 500) {
      for (const [id, entry] of this.shared.tokens) {
        if (entry.refreshAt <= this.now()) this.shared.tokens.delete(id);
      }
    }
    this.shared.tokens.set(this.config.installationId, token);
    return token.value;
  }

  private async call(
    method: string,
    path: string,
    body?: unknown,
    options: CallOptions = {},
  ): Promise<Response> {
    const bearer =
      options.auth === 'app'
        ? createAppJwt(this.config.appId, this.key, Math.floor(this.now() / 1000))
        : await this.installationToken();
    let res: Response;
    try {
      res = await this.fetchFn(`${GITHUB_API}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${bearer}`,
          'user-agent': 'hiremind-api',
          'x-github-api-version': API_VERSION,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new GitHubError('request_failed', true);
    }
    if (res.ok || options.accept?.includes(res.status) === true) return res;
    // Solo el estado: el cuerpo de error de GitHub no se propaga ni se registra.
    const retryable = res.status >= 500 || res.status === 429 || res.status === 403;
    throw new GitHubError(`status_${String(res.status)}`, retryable);
  }
}

function repoPath(fullName: string): string {
  const [owner = '', name = ''] = fullName.split('/');
  return `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

async function commitSha(res: Response): Promise<string> {
  const parsed = putFileSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new GitHubError('put_file_response_invalid', false);
  return parsed.data.commit.sha;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}
