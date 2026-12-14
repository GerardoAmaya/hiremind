import { createHash } from 'node:crypto';
import { extractTarball } from '../org-repo/tarball.js';
import {
  assertBranch,
  assertRepoFullName,
  assertRepoName,
  assertRepoPath,
  assertSha,
  assertSnapshotPath,
  assertUsername,
  assertWorkflowFile,
  type CompareFile,
  type CreatedRepo,
  GitHubError,
  GitHubGateway,
  type GitHubUser,
  GitHubUnavailableError,
  type InstallationRepo,
  type PullRequestRef,
  type ReviewCommentInput,
  type SnapshotFile,
  type TreeStats,
} from './github.gateway.js';

type FakeGitHubCallBase =
  | { op: 'getUser'; username: string }
  | { op: 'createRepoFromTemplate'; templateRepo: string; name: string; isPrivate: boolean }
  | { op: 'putFile'; repo: string; path: string; content: string; message: string }
  | {
      op: 'commitFiles';
      repo: string;
      branch: string;
      files: { path: string; content: string }[];
      message: string;
    }
  | { op: 'addCollaborator'; repo: string; username: string; permission: 'push' }
  | { op: 'setCollaboratorPermission'; repo: string; username: string; permission: 'pull' }
  | { op: 'dispatchWorkflow'; repo: string; workflow: string; inputs: Record<string, string> }
  | { op: 'compareCommits'; repo: string; base: string; head: string }
  | { op: 'getFileContent'; repo: string; path: string; ref: string }
  | { op: 'ensureBranch'; repo: string; branch: string; sha: string }
  | { op: 'protectBranch'; repo: string; branch: string }
  | { op: 'findOrCreatePullRequest'; repo: string; head: string; base: string; title: string }
  | {
      op: 'createReview';
      repo: string;
      pullNumber: number;
      commitId: string;
      body: string;
      comments: ReviewCommentInput[];
    }
  // F4.6
  | { op: 'listInstallationRepos'; page: number; perPage: number }
  | { op: 'getRepoById'; repoId: number }
  | { op: 'getBranchHead'; repo: string; branch: string }
  | { op: 'getTreeStats'; repo: string; sha: string }
  | { op: 'downloadTarball'; repo: string; sha: string; maxBytes: number }
  | { op: 'createRepo'; repo: string; name: string }
  | { op: 'pushSnapshot'; repo: string; branch: string; paths: string[]; message: string };

/**
 * Llamada registrada. `installationId` solo aparece en las hechas con el gateway de otra
 * instalación (F4.6, forInstallation); las de la instalación por defecto no lo llevan.
 */
export type FakeGitHubCall = FakeGitHubCallBase & { installationId?: number };

/** Instalación por defecto (organización de retos) en los mapas por instalación del doble. */
export const FAKE_DEFAULT_INSTALLATION = 0;

/** Mapa compartido con la instancia original (forInstallation) o uno nuevo. */
function sharedMap<K, V>(parent: Map<K, V> | undefined): Map<K, V> {
  return parent ?? new Map<K, V>();
}

/**
 * Doble en memoria de la GitHub App (tests y desarrollo local sin App). Valida las entradas como
 * la real, registra cada llamada y guarda los permisos actuales de cada colaborador. Las
 * instancias de forInstallation comparten todo el estado con la original.
 */
export class FakeGitHubGateway extends GitHubGateway {
  readonly isReal = false;
  readonly installationId: number | null;
  readonly calls: FakeGitHubCall[];
  /** Usuarios que NO existen en GitHub (todos los demás sí). */
  readonly missingUsers: Set<string>;
  /** repo -> usuario -> permiso actual. */
  readonly permissions: Map<string, Map<string, 'push' | 'pull'>>;
  readonly repos: Map<string, CreatedRepo>;
  /** Fallo programado para la próxima llamada a una operación (prueba de reintentos). */
  readonly failNext: Map<FakeGitHubCall['op'], GitHubError>;
  /** F5: diff que devuelve compareCommits por repo (en minúsculas); vacío si no hay. */
  readonly compareFiles: Map<string, CompareFile[]>;
  /** F5: archivos por `repo@ref:path` para getFileContent. */
  readonly fileContents: Map<string, string>;
  /** F5: ramas creadas (`repo#branch` -> sha) y PRs (`repo#head` -> PR). */
  readonly branches: Map<string, string>;
  readonly pulls: Map<string, PullRequestRef>;
  /** Ramas protegidas por `repo#rama` (repo en minúsculas). */
  readonly protectedBranches: Set<string>;
  /** F4.6: repos visibles por instalación (FAKE_DEFAULT_INSTALLATION = la de retos). */
  readonly installationRepos: Map<number, InstallationRepo[]>;
  /** F4.6: HEAD por `repo#branch` (minúsculas en el repo). */
  readonly branchHeads: Map<string, string>;
  /** F4.6: tamaño del árbol por `repo@sha`; sin entrada = 10 archivos, 10 KB. */
  readonly treeStats: Map<string, TreeStats>;
  /** F4.6: tarball (gzip) por `repo@sha`. */
  readonly tarballs: Map<string, Buffer>;
  /** F4.6: snapshot subido por repo (minúsculas): rutas y contenido. */
  readonly snapshots: Map<string, SnapshotFile[]>;
  private readonly counters: { review: number; repo: number };

  constructor(
    readonly org = 'hiremind-challenges-test',
    parent?: FakeGitHubGateway,
    installationId: number | null = null,
  ) {
    super();
    this.installationId = installationId;
    this.calls = parent?.calls ?? [];
    this.missingUsers = parent?.missingUsers ?? new Set();
    this.permissions = sharedMap(parent?.permissions);
    this.repos = sharedMap(parent?.repos);
    this.failNext = sharedMap(parent?.failNext);
    this.compareFiles = sharedMap(parent?.compareFiles);
    this.fileContents = sharedMap(parent?.fileContents);
    this.branches = sharedMap(parent?.branches);
    this.pulls = sharedMap(parent?.pulls);
    this.protectedBranches = parent?.protectedBranches ?? new Set<string>();
    this.installationRepos = sharedMap(parent?.installationRepos);
    this.branchHeads = sharedMap(parent?.branchHeads);
    this.treeStats = sharedMap(parent?.treeStats);
    this.tarballs = sharedMap(parent?.tarballs);
    this.snapshots = sharedMap(parent?.snapshots);
    this.counters = parent?.counters ?? { review: 0, repo: 0 };
  }

  forInstallation(installationId: number, owner: string): GitHubGateway {
    if (!Number.isSafeInteger(installationId) || installationId <= 0) {
      throw new GitHubError('invalid_installation', false);
    }
    assertUsername(owner);
    return new FakeGitHubGateway(owner, this, installationId);
  }

  private record(call: FakeGitHubCallBase): void {
    this.calls.push(
      this.installationId === null ? call : { ...call, installationId: this.installationId },
    );
  }

  private maybeFail(op: FakeGitHubCall['op']): void {
    const error = this.failNext.get(op);
    if (error !== undefined) {
      this.failNext.delete(op);
      throw error;
    }
  }

  // ---------- F4.6 ----------

  private visibleRepos(): InstallationRepo[] {
    return this.installationRepos.get(this.installationId ?? FAKE_DEFAULT_INSTALLATION) ?? [];
  }

  listInstallationRepos(
    page: number,
    perPage: number,
  ): Promise<{ repos: InstallationRepo[]; hasMore: boolean }> {
    this.record({ op: 'listInstallationRepos', page, perPage });
    this.maybeFail('listInstallationRepos');
    const all = this.visibleRepos();
    const start = (page - 1) * perPage;
    return Promise.resolve({
      repos: all.slice(start, start + perPage).map((r) => ({ ...r })),
      hasMore: start + perPage < all.length,
    });
  }

  getRepoById(repoId: number): Promise<InstallationRepo | null> {
    this.record({ op: 'getRepoById', repoId });
    this.maybeFail('getRepoById');
    const found = this.visibleRepos().find((r) => r.id === repoId);
    return Promise.resolve(found === undefined ? null : { ...found });
  }

  getBranchHead(repo: string, branch: string): Promise<string> {
    assertRepoFullName(repo);
    assertBranch(branch);
    this.record({ op: 'getBranchHead', repo, branch });
    this.maybeFail('getBranchHead');
    const sha = this.branchHeads.get(`${repo.toLowerCase()}#${branch}`);
    if (sha === undefined) return Promise.reject(new GitHubError('status_404', false));
    return Promise.resolve(sha);
  }

  getTreeStats(repo: string, sha: string, dirs: readonly string[] = []): Promise<TreeStats> {
    assertRepoFullName(repo);
    assertSha(sha);
    this.record({ op: 'getTreeStats', repo, sha });
    this.maybeFail('getTreeStats');
    const stats = this.treeStats.get(`${repo.toLowerCase()}@${sha}`) ?? {
      files: 10,
      bytes: 10_000,
      truncated: false,
    };
    if (dirs.length === 0) return Promise.resolve(stats);
    // Reto propio: los archivos por carpeta salen del tarball simulado (misma fuente que el runner).
    const tarball = this.tarballs.get(`${repo.toLowerCase()}@${sha}`);
    const paths = tarball === undefined ? [] : extractTarball(tarball).map((e) => e.path);
    const dirFiles = Object.fromEntries(
      dirs.map((d) => [d, paths.filter((p) => p.startsWith(`${d}/`)).length]),
    );
    return Promise.resolve({ ...stats, dirFiles });
  }

  downloadTarball(repo: string, sha: string, maxBytes: number): Promise<Buffer> {
    assertRepoFullName(repo);
    assertSha(sha);
    this.record({ op: 'downloadTarball', repo, sha, maxBytes });
    this.maybeFail('downloadTarball');
    const data = this.tarballs.get(`${repo.toLowerCase()}@${sha}`);
    if (data === undefined) return Promise.reject(new GitHubError('status_404', false));
    if (data.length > maxBytes) return Promise.reject(new GitHubError('tarball_too_large', false));
    return Promise.resolve(Buffer.from(data));
  }

  createRepo(name: string): Promise<CreatedRepo> {
    assertRepoName(name);
    const fullName = `${this.org}/${name}`;
    this.record({ op: 'createRepo', repo: fullName, name });
    this.maybeFail('createRepo');
    let repo = this.repos.get(fullName);
    if (repo === undefined) {
      this.counters.repo += 1;
      repo = {
        fullName,
        htmlUrl: `https://github.com/${fullName}`,
        defaultBranch: 'main',
        id: 900_000 + this.counters.repo,
      };
      this.repos.set(fullName, repo);
    }
    return Promise.resolve({ ...repo });
  }

  pushSnapshot(
    repo: string,
    branch: string,
    files: readonly SnapshotFile[],
    message: string,
  ): Promise<string> {
    assertRepoFullName(repo);
    assertBranch(branch);
    for (const file of files) assertSnapshotPath(file.path);
    this.record({ op: 'pushSnapshot', repo, branch, paths: files.map((f) => f.path), message });
    this.maybeFail('pushSnapshot');
    this.snapshots.set(
      repo.toLowerCase(),
      files.map((f) => ({ ...f, content: Buffer.from(f.content) })),
    );
    const hash = createHash('sha1').update(`${repo}:${branch}:snapshot`);
    for (const file of files) hash.update(file.path).update(file.content);
    return Promise.resolve(hash.digest('hex'));
  }

  getUser(username: string): Promise<GitHubUser | null> {
    assertUsername(username);
    this.record({ op: 'getUser', username });
    this.maybeFail('getUser');
    if (this.missingUsers.has(username.toLowerCase())) return Promise.resolve(null);
    return Promise.resolve({ login: username, id: 1000 });
  }

  createRepoFromTemplate(
    templateRepo: string,
    name: string,
    isPrivate = true,
  ): Promise<CreatedRepo> {
    assertRepoFullName(templateRepo);
    assertRepoName(name);
    this.record({ op: 'createRepoFromTemplate', templateRepo, name, isPrivate });
    this.maybeFail('createRepoFromTemplate');
    const fullName = `${this.org}/${name}`;
    const repo = this.repos.get(fullName) ?? {
      fullName,
      htmlUrl: `https://github.com/${fullName}`,
      defaultBranch: 'main',
    };
    this.repos.set(fullName, repo);
    return Promise.resolve(repo);
  }

  putFile(repo: string, path: string, content: string, message: string): Promise<string> {
    assertRepoFullName(repo);
    assertRepoPath(path);
    this.record({ op: 'putFile', repo, path, content, message });
    this.maybeFail('putFile');
    return Promise.resolve(createHash('sha1').update(`${repo}:${path}:${content}`).digest('hex'));
  }

  commitFiles(
    repo: string,
    branch: string,
    files: readonly { path: string; content: string }[],
    message: string,
  ): Promise<string> {
    assertRepoFullName(repo);
    assertBranch(branch);
    for (const file of files) assertRepoPath(file.path);
    this.record({
      op: 'commitFiles',
      repo,
      branch,
      files: files.map((f) => ({ ...f })),
      message,
    });
    this.maybeFail('commitFiles');
    const hash = createHash('sha1').update(`${repo}:${branch}`);
    for (const file of files) hash.update(`${file.path}:${file.content}`);
    return Promise.resolve(hash.digest('hex'));
  }

  addCollaborator(repo: string, username: string, permission: 'push'): Promise<void> {
    assertRepoFullName(repo);
    assertUsername(username);
    this.record({ op: 'addCollaborator', repo, username, permission });
    this.maybeFail('addCollaborator');
    this.setPermission(repo, username, permission);
    return Promise.resolve();
  }

  setCollaboratorPermission(repo: string, username: string, permission: 'pull'): Promise<void> {
    assertRepoFullName(repo);
    assertUsername(username);
    this.record({ op: 'setCollaboratorPermission', repo, username, permission });
    this.maybeFail('setCollaboratorPermission');
    this.setPermission(repo, username, permission);
    return Promise.resolve();
  }

  dispatchWorkflow(repo: string, workflow: string, inputs: Record<string, string>): Promise<void> {
    assertRepoFullName(repo);
    assertWorkflowFile(workflow);
    this.record({ op: 'dispatchWorkflow', repo, workflow, inputs });
    this.maybeFail('dispatchWorkflow');
    return Promise.resolve();
  }

  compareCommits(repo: string, base: string, head: string): Promise<CompareFile[]> {
    assertRepoFullName(repo);
    assertSha(base);
    assertSha(head);
    this.record({ op: 'compareCommits', repo, base, head });
    this.maybeFail('compareCommits');
    return Promise.resolve(
      (this.compareFiles.get(repo.toLowerCase()) ?? []).map((f) => ({ ...f })),
    );
  }

  getFileContent(repo: string, path: string, ref: string): Promise<string | null> {
    assertRepoFullName(repo);
    assertRepoPath(path);
    assertSha(ref);
    this.record({ op: 'getFileContent', repo, path, ref });
    this.maybeFail('getFileContent');
    return Promise.resolve(this.fileContents.get(`${repo.toLowerCase()}@${ref}:${path}`) ?? null);
  }

  ensureBranch(repo: string, branch: string, sha: string): Promise<void> {
    assertRepoFullName(repo);
    assertBranch(branch);
    assertSha(sha);
    this.record({ op: 'ensureBranch', repo, branch, sha });
    this.maybeFail('ensureBranch');
    this.branches.set(`${repo.toLowerCase()}#${branch}`, sha);
    return Promise.resolve();
  }

  protectBranch(repo: string, branch: string): Promise<void> {
    assertRepoFullName(repo);
    assertBranch(branch);
    this.record({ op: 'protectBranch', repo, branch });
    this.maybeFail('protectBranch');
    this.protectedBranches.add(`${repo.toLowerCase()}#${branch}`);
    return Promise.resolve();
  }

  findOrCreatePullRequest(
    repo: string,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<PullRequestRef> {
    assertRepoFullName(repo);
    assertBranch(input.head);
    assertBranch(input.base);
    this.record({
      op: 'findOrCreatePullRequest',
      repo,
      head: input.head,
      base: input.base,
      title: input.title,
    });
    this.maybeFail('findOrCreatePullRequest');
    const key = `${repo.toLowerCase()}#${input.head}`;
    const existing = this.pulls.get(key);
    if (existing !== undefined) return Promise.resolve(existing);
    const pull = {
      number: this.pulls.size + 1,
      htmlUrl: `https://github.com/${repo}/pull/${String(this.pulls.size + 1)}`,
    };
    this.pulls.set(key, pull);
    return Promise.resolve(pull);
  }

  createReview(
    repo: string,
    pullNumber: number,
    input: { commitId: string; body: string; comments: readonly ReviewCommentInput[] },
  ): Promise<{ id: number }> {
    assertRepoFullName(repo);
    assertSha(input.commitId);
    for (const c of input.comments) assertRepoPath(c.path);
    this.record({
      op: 'createReview',
      repo,
      pullNumber,
      commitId: input.commitId,
      body: input.body,
      comments: input.comments.map((c) => ({ ...c })),
    });
    this.maybeFail('createReview');
    this.counters.review += 1;
    return Promise.resolve({ id: this.counters.review });
  }

  permissionOf(repo: string, username: string): 'push' | 'pull' | undefined {
    return this.permissions.get(repo.toLowerCase())?.get(username.toLowerCase());
  }

  private setPermission(repo: string, username: string, permission: 'push' | 'pull'): void {
    const key = repo.toLowerCase();
    const users = this.permissions.get(key) ?? new Map<string, 'push' | 'pull'>();
    users.set(username.toLowerCase(), permission);
    this.permissions.set(key, users);
  }
}

/** Producción sin GitHub App configurada: toda operación falla de forma controlada (503). */
export class UnconfiguredGitHubGateway extends GitHubGateway {
  readonly isReal = false;
  readonly org = 'unconfigured';
  readonly installationId = null;

  private fail(): Promise<never> {
    return Promise.reject(new GitHubUnavailableError());
  }
  forInstallation(): GitHubGateway {
    return this;
  }
  listInstallationRepos(): Promise<{ repos: InstallationRepo[]; hasMore: boolean }> {
    return this.fail();
  }
  getRepoById(): Promise<InstallationRepo | null> {
    return this.fail();
  }
  getBranchHead(): Promise<string> {
    return this.fail();
  }
  getTreeStats(): Promise<TreeStats> {
    return this.fail();
  }
  downloadTarball(): Promise<Buffer> {
    return this.fail();
  }
  createRepo(): Promise<CreatedRepo> {
    return this.fail();
  }
  pushSnapshot(): Promise<string> {
    return this.fail();
  }
  getUser(): Promise<GitHubUser | null> {
    return this.fail();
  }
  createRepoFromTemplate(): Promise<CreatedRepo> {
    return this.fail();
  }
  putFile(): Promise<string> {
    return this.fail();
  }
  commitFiles(): Promise<string> {
    return this.fail();
  }
  addCollaborator(): Promise<void> {
    return this.fail();
  }
  setCollaboratorPermission(): Promise<void> {
    return this.fail();
  }
  dispatchWorkflow(): Promise<void> {
    return this.fail();
  }
  compareCommits(): Promise<CompareFile[]> {
    return this.fail();
  }
  getFileContent(): Promise<string | null> {
    return this.fail();
  }
  ensureBranch(): Promise<void> {
    return this.fail();
  }
  protectBranch(): Promise<void> {
    return this.fail();
  }
  findOrCreatePullRequest(): Promise<PullRequestRef> {
    return this.fail();
  }
  createReview(): Promise<{ id: number }> {
    return this.fail();
  }
}
