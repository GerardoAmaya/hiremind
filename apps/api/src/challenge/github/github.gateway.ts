import { randomBytes } from 'node:crypto';
import {
  challengeTemplateSourceSchema,
  githubUsernameSchema,
  type ChallengeTemplateKey,
} from '@hiremind/shared';
import { isSafeRepoPath } from '../org-repo/tarball.js';

/** Repo de GitHub `owner/name` (validado antes de armar cualquier URL). */
export const REPO_FULL_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
/** Ruta de archivo dentro de un repo: segmentos simples, sin `..`. */
const REPO_PATH = /^(?!.*\.\.)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const WORKFLOW_FILE = /^[A-Za-z0-9._-]{1,100}\.ya?ml$/;

export interface GitHubUser {
  login: string;
  id: number;
}

export interface CreatedRepo {
  /** owner/name tal como lo devuelve GitHub. */
  fullName: string;
  htmlUrl: string;
  defaultBranch: string;
  /** F4.6: id numérico del repo (el webhook de push se asocia también por id). */
  id?: number;
}

/** F4.6: repo visible para una instalación (lista blanca de lo que se usa). */
export interface InstallationRepo {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
}

/** F4.6: archivo del snapshot del repo base que se sube al repo del candidato. */
export interface SnapshotFile {
  path: string;
  content: Buffer;
  /** 100755 = ejecutable (scripts); el resto 100644. */
  executable: boolean;
}

/** F4.6: tamaño del árbol de un commit (validación de topes sin descargar el repo). */
export interface TreeStats {
  files: number;
  bytes: number;
  /** GitHub recortó el árbol (más de 100 000 entradas o 7 MB): se trata como demasiado grande. */
  truncated: boolean;
  /**
   * Reto propio nivel 2: archivos regulares (sin symlinks) bajo cada carpeta pedida en `dirs`
   * (ruta exacta, como la monta el runner). Solo presente si se pidieron carpetas.
   */
  dirFiles?: Record<string, number>;
}

/** Archivo de la API de compare (F5): `patch` es null en binarios o diffs demasiado grandes. */
export interface CompareFile {
  filename: string;
  previousFilename: string | null;
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  patch: string | null;
}

export interface PullRequestRef {
  number: number;
  htmlUrl: string;
}

export interface ReviewCommentInput {
  path: string;
  /** Línea del archivo nuevo (lado RIGHT del diff). */
  line: number;
  body: string;
}

const SHA40 = /^[0-9a-f]{40}$/;

export function assertSha(value: string): void {
  if (!SHA40.test(value)) throw new GitHubError('invalid_sha', false);
}

/** Fallo controlado de GitHub. Nunca lleva el cuerpo de la respuesta (puede traer datos internos). */
export class GitHubError extends Error {
  constructor(
    readonly reason: string,
    /** true si reintentar tiene sentido (5xx, red, límite de tasa). */
    readonly retryable: boolean,
  ) {
    super(`GitHub request failed: ${reason}`);
    this.name = 'GitHubError';
  }
}

/** GitHub App sin configurar en producción: el motor responde 503 en vez de usar un doble. */
export class GitHubUnavailableError extends GitHubError {
  constructor() {
    super('not_configured', false);
    this.name = 'GitHubUnavailableError';
  }
}

export function assertRepoFullName(value: string): void {
  if (!REPO_FULL_NAME.test(value)) throw new GitHubError('invalid_repo', false);
}

export function assertRepoName(value: string): void {
  if (!REPO_NAME.test(value)) throw new GitHubError('invalid_repo_name', false);
}

export function assertRepoPath(value: string): void {
  if (!REPO_PATH.test(value) || value.length > 200) throw new GitHubError('invalid_path', false);
}

/**
 * F4.6: ruta de un archivo del snapshot del repo de la empresa (admite espacios y Unicode, como
 * GitHub), sin `..`, `\\`, segmentos vacíos ni caracteres de control.
 */
export function assertSnapshotPath(value: string): void {
  if (!isSafeRepoPath(value) || /^\.git(?:\/|$)/.test(value)) {
    throw new GitHubError('invalid_path', false);
  }
}

/** Rama de git: segmentos simples, sin `..` (la usa la API de Git Data en la ruta del ref). */
export function assertBranch(value: string): void {
  if (!REPO_PATH.test(value) || value.length > 100) throw new GitHubError('invalid_branch', false);
}

export function assertWorkflowFile(value: string): void {
  if (!WORKFLOW_FILE.test(value)) throw new GitHubError('invalid_workflow', false);
}

export function assertUsername(value: string): void {
  if (!githubUsernameSchema.safeParse(value).success) {
    throw new GitHubError('invalid_username', false);
  }
}

/**
 * Operaciones de la GitHub App que usa el motor de retos. Implementaciones: HTTP real (App con
 * JWT RS256 y token de instalación) y un doble en memoria para tests y desarrollo sin App.
 */
export abstract class GitHubGateway {
  /** Organización donde viven las plantillas y los repos de los candidatos. */
  abstract readonly org: string;
  /** true si es la App real (los runners de GitHub Actions solo funcionan con ella). */
  abstract readonly isReal: boolean;
  /**
   * F4.6: instalación cuyo token usa esta instancia. null = la instalación por defecto de la
   * organización de retos (GITHUB_APP_INSTALLATION_ID).
   */
  abstract readonly installationId: number | null;

  /**
   * F4.6: la misma App con el token de otra instalación (la de una empresa), con `owner` como
   * organización. Los tokens se cachean por instalación y se renuevan antes de vencer.
   */
  abstract forInstallation(installationId: number, owner: string): GitHubGateway;

  /** Usuario público de GitHub, o null si no existe. */
  abstract getUser(username: string): Promise<GitHubUser | null>;
  /** Crea un repo (privado por defecto) desde un repo plantilla. Idempotente si ya existe. */
  abstract createRepoFromTemplate(
    templateRepo: string,
    name: string,
    isPrivate?: boolean,
  ): Promise<CreatedRepo>;
  /** Crea o reemplaza un archivo con un commit. Devuelve el SHA del commit. */
  abstract putFile(repo: string, path: string, content: string, message: string): Promise<string>;
  /**
   * Crea o reemplaza varios archivos en UN solo commit sobre la rama dada (F4.5: la app QA con sus
   * fallas + CHALLENGE.md). Devuelve el SHA del commit.
   */
  abstract commitFiles(
    repo: string,
    branch: string,
    files: readonly { path: string; content: string }[],
    message: string,
  ): Promise<string>;
  /** Invita (o actualiza) a un colaborador con permiso push. */
  abstract addCollaborator(repo: string, username: string, permission: 'push'): Promise<void>;
  /** Baja el permiso a solo lectura y cancela invitaciones pendientes con escritura. */
  abstract setCollaboratorPermission(
    repo: string,
    username: string,
    permission: 'pull',
  ): Promise<void>;
  /** Dispara un workflow_dispatch en la rama por defecto del repo. */
  abstract dispatchWorkflow(
    repo: string,
    workflow: string,
    inputs: Record<string, string>,
  ): Promise<void>;

  /**
   * Mejor esfuerzo: protege la rama (cambios solo por PR, sin force push ni borrado). Puede fallar
   * (repo privado en organización gratuita, la App sin permiso de administración): el llamador
   * trata cualquier GitHubError como «no aplicada».
   */
  abstract protectBranch(repo: string, branch: string): Promise<void>;

  // ---------- F5: calificación ----------

  /** Archivos cambiados entre dos commits (API de compare, máx. 300 archivos). */
  abstract compareCommits(repo: string, base: string, head: string): Promise<CompareFile[]>;
  /** Contenido de un archivo en un commit (UTF-8, máx. 256 KiB), o null si no existe. */
  abstract getFileContent(repo: string, path: string, ref: string): Promise<string | null>;
  /** Crea (o mueve) una rama propia de HireMind al SHA dado. */
  abstract ensureBranch(repo: string, branch: string, sha: string): Promise<void>;
  /** PR abierto (o cerrado) de `head` contra `base`, o uno nuevo. Idempotente. */
  abstract findOrCreatePullRequest(
    repo: string,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<PullRequestRef>;
  /** Review de tipo COMMENT con comentarios en línea sobre `commitId`. */
  abstract createReview(
    repo: string,
    pullNumber: number,
    input: { commitId: string; body: string; comments: readonly ReviewCommentInput[] },
  ): Promise<{ id: number }>;

  // ---------- F4.6: repo base propio de la empresa ----------

  /** Repos que ve la instalación (paginado, máx. 100 por página). */
  abstract listInstallationRepos(
    page: number,
    perPage: number,
  ): Promise<{ repos: InstallationRepo[]; hasMore: boolean }>;
  /** Repo por id, o null si la instalación ya no lo ve. */
  abstract getRepoById(repoId: number): Promise<InstallationRepo | null>;
  /** SHA de la HEAD de una rama. */
  abstract getBranchHead(repo: string, branch: string): Promise<string>;
  /** Cantidad de archivos y bytes del árbol de un commit (API de árboles, recursiva). */
  abstract getTreeStats(repo: string, sha: string, dirs?: readonly string[]): Promise<TreeStats>;
  /** Tarball (gzip) del commit, con tope de bytes al descargarlo (stream cortado al pasarse). */
  abstract downloadTarball(repo: string, sha: string, maxBytes: number): Promise<Buffer>;
  /** Crea un repo privado (con un commit inicial) en `org`. Idempotente si ya existe. */
  abstract createRepo(name: string): Promise<CreatedRepo>;
  /**
   * Reemplaza la rama por UN commit raíz (sin historial) con exactamente estos archivos. Devuelve
   * el SHA del commit.
   */
  abstract pushSnapshot(
    repo: string,
    branch: string,
    files: readonly SnapshotFile[],
    message: string,
  ): Promise<string>;
}

/**
 * Plantillas con repo en GitHub. PRODUCT y HR son entregables y ACCOUNTING y AUDIT son CASE: todos
 * viven dentro de la plataforma, sin repo.
 */
export type RepoTemplateKey = Extract<ChallengeTemplateKey, 'API' | 'FULLSTACK' | 'QA'>;

export function isRepoTemplate(key: ChallengeTemplateKey): key is RepoTemplateKey {
  return key === 'API' || key === 'FULLSTACK' || key === 'QA';
}

/** Repos plantilla de la organización de retos, por plantilla curada. */
export const BUILTIN_TEMPLATE_REPOS: Record<RepoTemplateKey, string> = {
  API: 'template-api',
  FULLSTACK: 'template-fullstack',
  // F4.5: app Fastify con arnés de tests vacío (apps/runner/templates/qa).
  QA: 'template-qa',
};

/**
 * Repo plantilla curado del que sale el del candidato (`builtin`). Los retos `org_repo` (F4.6) no
 * usan plantilla: el repo del candidato se arma con el snapshot del commit fijado (ver
 * OrgRepoSnapshotService).
 */
export function resolveTemplateRepo(challenge: { templateSource: unknown }, org: string): string {
  const source = challengeTemplateSourceSchema.parse(challenge.templateSource);
  if (source.kind !== 'builtin') throw new GitHubError('no_template_repo', false);
  if (!isRepoTemplate(source.key)) throw new GitHubError('no_template_repo', false);
  return `${org}/${BUILTIN_TEMPLATE_REPOS[source.key]}`;
}

/**
 * F4.6: gateway del repo de un candidato. Si vive en la organización de la empresa (home ORG) se
 * usa SU instalación; si no, la instalación por defecto de la organización de retos.
 */
export function gatewayForRepo(
  github: GitHubGateway,
  repo: { installationId: bigint | number | null; owner: string | null },
): GitHubGateway {
  if (repo.installationId === null || repo.owner === null) return github;
  return github.forInstallation(Number(repo.installationId), repo.owner);
}

/**
 * Nombre del repo del candidato: `ch-<slug corto de la vacante>-<aleatorio>`. Nunca lleva datos
 * del candidato (nombre, correo ni usuario de GitHub).
 */
export function candidateRepoName(jobTitle: string): string {
  const slug = jobTitle
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
  const random = randomBytes(5).toString('hex');
  return `ch-${slug.length > 0 ? `${slug}-` : ''}${random}`;
}
