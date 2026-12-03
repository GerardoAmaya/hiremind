import { createHash } from 'node:crypto';
import {
  assertBranch,
  assertRepoFullName,
  assertRepoName,
  assertRepoPath,
  assertUsername,
  assertWorkflowFile,
  type CreatedRepo,
  GitHubError,
  GitHubGateway,
  type GitHubUser,
  GitHubUnavailableError,
} from './github.gateway.js';

export type FakeGitHubCall =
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
  | { op: 'dispatchWorkflow'; repo: string; workflow: string; inputs: Record<string, string> };

/**
 * Doble en memoria de la GitHub App (tests y desarrollo local sin App). Valida las entradas como
 * la real, registra cada llamada y guarda los permisos actuales de cada colaborador.
 */
export class FakeGitHubGateway extends GitHubGateway {
  readonly isReal = false;
  readonly calls: FakeGitHubCall[] = [];
  /** Usuarios que NO existen en GitHub (todos los demás sí). */
  readonly missingUsers = new Set<string>();
  /** repo -> usuario -> permiso actual. */
  readonly permissions = new Map<string, Map<string, 'push' | 'pull'>>();
  readonly repos = new Map<string, CreatedRepo>();
  /** Fallo programado para la próxima llamada a una operación (prueba de reintentos). */
  readonly failNext = new Map<FakeGitHubCall['op'], GitHubError>();

  constructor(readonly org = 'hiremind-challenges-test') {
    super();
  }

  private maybeFail(op: FakeGitHubCall['op']): void {
    const error = this.failNext.get(op);
    if (error !== undefined) {
      this.failNext.delete(op);
      throw error;
    }
  }

  getUser(username: string): Promise<GitHubUser | null> {
    assertUsername(username);
    this.calls.push({ op: 'getUser', username });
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
    this.calls.push({ op: 'createRepoFromTemplate', templateRepo, name, isPrivate });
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
    this.calls.push({ op: 'putFile', repo, path, content, message });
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
    this.calls.push({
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
    this.calls.push({ op: 'addCollaborator', repo, username, permission });
    this.maybeFail('addCollaborator');
    this.setPermission(repo, username, permission);
    return Promise.resolve();
  }

  setCollaboratorPermission(repo: string, username: string, permission: 'pull'): Promise<void> {
    assertRepoFullName(repo);
    assertUsername(username);
    this.calls.push({ op: 'setCollaboratorPermission', repo, username, permission });
    this.maybeFail('setCollaboratorPermission');
    this.setPermission(repo, username, permission);
    return Promise.resolve();
  }

  dispatchWorkflow(repo: string, workflow: string, inputs: Record<string, string>): Promise<void> {
    assertRepoFullName(repo);
    assertWorkflowFile(workflow);
    this.calls.push({ op: 'dispatchWorkflow', repo, workflow, inputs });
    this.maybeFail('dispatchWorkflow');
    return Promise.resolve();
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

  private fail(): Promise<never> {
    return Promise.reject(new GitHubUnavailableError());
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
}
