import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  GITHUB_REPOS_PAGE_SIZE,
  GITHUB_TEMPLATES_MAX,
  isOrgRepoConnectEnabled,
  repoValidationResultSchema,
  type ApiEnv,
  type CandidateRepoHome,
  type GithubConnection,
  type GithubConnectionResponse,
  type GithubRepoListResponse,
  type GithubTemplate,
  type GithubTemplateListResponse,
  type GithubSetupResult,
  type OrgRepoTemplateSource,
  type RepoValidationResult,
} from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../../audit/audit.js';
import type { AuthContext } from '../../auth/guards.js';
import { safeEqual } from '../../auth/google/google-oidc.client.js';
import { TokenService } from '../../auth/token.service.js';
import { ApiError, conflict, notFound } from '../../common/api-error.js';
import { API_ENV } from '../../config.js';
import { DbService, type Tx } from '../../db/db.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { GitHubError, GitHubGateway } from '../github/github.gateway.js';
import { GitHubUserAuth } from './github-user-auth.js';
import { validateOrgRepo } from './repo-validation.js';
import { VACANCY_REPO_PREFIX } from '../job-repo/job-repo-name.js';

/** Vida de la cookie de estado de la instalación (10 min, como la de Google). */
export const GITHUB_INSTALL_TTL_SECONDS = 10 * 60;
/** Cookie de estado (httpOnly, SameSite=Lax) y la ruta que la ve el navegador tras el rewrite. */
export const GITHUB_INSTALL_COOKIE = 'hm_gh_state';
export const GITHUB_COOKIE_PATH = '/api/v1/github';

const b64url43 = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const UUID = z.uuid();
const INSTALLATION_ID = z.string().regex(/^[1-9]\d{0,15}$/);
/**
 * inst: solo en la segunda vuelta (ver completeSetup). Lo firma la API tras la primera vuelta,
 * así que viaja protegido; la propiedad de la instalación se sigue comprobando con OAuth.
 */
const stateClaimsSchema = z.object({
  st: b64url43,
  org: UUID,
  usr: UUID,
  inst: INSTALLATION_ID.optional(),
});

/** Resultado del callback: o se muestra un resultado en la web, o hace falta autorizar en GitHub. */
export type GithubSetupOutcome =
  | { readonly kind: 'result'; readonly result: GithubSetupResult }
  | { readonly kind: 'authorize'; readonly url: string; readonly cookie: string };

type UserInstallation = Awaited<ReturnType<GitHubUserAuth['listUserInstallations']>>[number];

const done = (result: GithubSetupResult): GithubSetupOutcome => ({ kind: 'result', result });

/** Lista blanca de lo que se usa del callback (el resto de la query se ignora). */
const setupQuerySchema = z.object({
  code: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/)
    .optional(),
  installation_id: INSTALLATION_ID.optional(),
  setup_action: z.enum(['install', 'update', 'request']).optional(),
  state: z.string().max(128).optional(),
});

export const orgRepoDisabled = () =>
  new ApiError(503, 'internal', 'Connecting a company repository is not available');
const githubUnavailable = () =>
  new ApiError(503, 'internal', 'GitHub is not available right now, try again in a moment');

const connectionSelect = {
  id: true,
  organizationId: true,
  installationId: true,
  accountLogin: true,
  accountType: true,
  status: true,
  candidateRepoHome: true,
  repoId: true,
  repoFullName: true,
  defaultBranch: true,
  lastValidatedSha: true,
  lastValidation: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type ConnectionRow = Prisma.GithubConnectionGetPayload<{ select: typeof connectionSelect }>;

/**
 * Dónde viven los repos NUEVOS: con la conexión ACTIVE y una cuenta de organización, en la
 * organización de la empresa; en cualquier otro caso (sin conexión, suspendida, revocada o cuenta
 * personal, que no admite repos creados con token de instalación) en la de HireMind. El campo
 * guardado `candidateRepoHome` ya no decide nada: solo se conserva por compatibilidad.
 */
export function effectiveHome(row: { status: string; accountType: string }): CandidateRepoHome {
  return row.status === 'ACTIVE' && row.accountType === 'Organization' ? 'ORG' : 'HIREMIND';
}

/**
 * Repos internos de HireMind que no pueden ser base de una vacante cuando la organización conectada
 * es la de retos: plantillas, el repo del runner, repos de candidatos (`ch-…`) y de vacantes.
 */
export function isInternalRepoName(name: string, runnerRepo?: string): boolean {
  const lower = name.toLowerCase();
  const runnerName = runnerRepo?.split('/')[1]?.toLowerCase();
  return (
    lower.startsWith('template-') ||
    lower.startsWith('ch-') ||
    lower.startsWith(`${VACANCY_REPO_PREFIX}-`) ||
    lower === 'runner' ||
    (runnerName !== undefined && lower === runnerName)
  );
}

export function toConnectionView(row: ConnectionRow): GithubConnection {
  const validation = repoValidationResultSchema.safeParse(row.lastValidation);
  return {
    id: row.id,
    accountLogin: row.accountLogin,
    accountType: row.accountType === 'Organization' ? 'Organization' : 'User',
    status: row.status,
    candidateRepoHome: effectiveHome(row),
    repo:
      row.repoId !== null && row.repoFullName !== null && row.defaultBranch !== null
        ? { id: Number(row.repoId), fullName: row.repoFullName, defaultBranch: row.defaultBranch }
        : null,
    lastValidation: validation.success ? validation.data : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * F4.6 · Conexión de la GitHub App de la empresa. La propiedad de la instalación se prueba con
 * OAuth (el usuario que autorizó la ve en GET /user/installations), nunca con el installation_id
 * que llega en la URL. Todo acceso posterior va filtrado por la empresa (extensión + RLS).
 */
@Injectable()
export class GithubConnectionService {
  private readonly logger = new Logger('GithubConnection');

  constructor(
    private readonly db: DbService,
    private readonly github: GitHubGateway,
    private readonly userAuth: GitHubUserAuth,
    private readonly tokens: TokenService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  get enabled(): boolean {
    return isOrgRepoConnectEnabled(this.env);
  }

  /** Gateway con el token de la instalación de la empresa. */
  gatewayFor(row: { installationId: bigint; accountLogin: string }): GitHubGateway {
    return this.github.forInstallation(Number(row.installationId), row.accountLogin);
  }

  private load(tx: Tx): Promise<ConnectionRow | null> {
    return tx.githubConnection.findFirst({ select: connectionSelect });
  }

  async view(): Promise<GithubConnectionResponse> {
    const row = await this.db.tenant((tx) => this.load(tx));
    return { enabled: this.enabled, connection: row === null ? null : toConnectionView(row) };
  }

  /** Inicio de la instalación (OWNER): URL de GitHub + cookie de estado firmada. */
  async startInstall(auth: AuthContext): Promise<{ url: string; cookie: string }> {
    const slug = this.env.GITHUB_APP_SLUG;
    if (!this.enabled || slug === undefined) throw orgRepoDisabled();
    const state = randomBytes(32).toString('base64url');
    const cookie = await this.tokens.signPurpose(
      'github_install',
      { st: state, org: auth.orgId, usr: auth.userId },
      GITHUB_INSTALL_TTL_SECONDS,
    );
    const url = new URL(`https://github.com/apps/${encodeURIComponent(slug)}/installations/new`);
    url.searchParams.set('state', state);
    return { url: url.toString(), cookie };
  }

  /**
   * Callback de la instalación. Devuelve el resultado que la web muestra; nunca lanza hacia el
   * navegador (cualquier fallo es un resultado controlado). El token de usuario vive solo aquí.
   */
  async completeSetup(
    rawQuery: unknown,
    stateCookie: string | undefined,
  ): Promise<GithubSetupOutcome> {
    if (!this.enabled) return done('unavailable');
    const claims = await this.tokens.verifyPurpose(
      'github_install',
      stateCookie,
      stateClaimsSchema,
    );
    const query = setupQuerySchema.safeParse(rawQuery);
    if (claims === null || !query.success) return done('invalid_state');
    // state en tiempo constante: liga la vuelta de GitHub al navegador que empezó la instalación.
    if (query.data.state === undefined || !safeEqual(query.data.state, claims.st)) {
      return done('invalid_state');
    }
    const { code, setup_action: action } = query.data;
    if (action === 'request') return done('cancelled');
    if (
      claims.inst !== undefined &&
      query.data.installation_id !== undefined &&
      query.data.installation_id !== claims.inst
    ) {
      return done('invalid_state');
    }
    const installationRaw = query.data.installation_id ?? claims.inst;
    if (installationRaw === undefined) return done('cancelled');
    if (code === undefined) {
      // Si la App ya estaba instalada, GitHub vuelve como "update" y sin código OAuth. Pedimos
      // autorizar (una sola vez: si ya lo intentamos, se da por cancelado) para poder comprobar
      // igual que el usuario administra esa instalación.
      if (claims.inst !== undefined) return done('cancelled');
      return this.authorizeRound(claims.org, claims.usr, installationRaw);
    }
    const installationId = Number(installationRaw);

    // El usuario sigue siendo OWNER de la empresa de la cookie (pudo perder el rol en 10 min).
    const owner = await this.db.asOrg(claims.org, (tx) =>
      tx.membership.findUnique({
        where: { organizationId_userId: { organizationId: claims.org, userId: claims.usr } },
        select: { role: true },
      }),
    );
    if (owner?.role !== 'OWNER') return done('not_authorized');

    let installation;
    try {
      const token = await this.userAuth.exchangeCode(code);
      try {
        const list = await this.userAuth.listUserInstallations(token);
        installation = list.find((i) => i.id === installationId);
      } finally {
        await this.userAuth.revokeToken(token);
      }
    } catch (error) {
      this.logger.warn(
        `Installation ownership check failed (${error instanceof GitHubError ? error.reason : 'unknown'})`,
      );
      return done(
        error instanceof GitHubError && error.retryable ? 'unavailable' : 'not_authorized',
      );
    }
    if (installation === undefined) return done('not_authorized');

    const found = installation;
    return done(await this.bindInstallation(claims.org, claims.usr, found));
  }

  /** Segunda vuelta: estado nuevo (con la instalación firmada) y URL de autorización OAuth. */
  private async authorizeRound(
    org: string,
    usr: string,
    inst: string,
  ): Promise<GithubSetupOutcome> {
    const clientId = this.env.GITHUB_APP_CLIENT_ID;
    if (clientId === undefined) return done('unavailable');
    const state = randomBytes(32).toString('base64url');
    const cookie = await this.tokens.signPurpose(
      'github_install',
      { st: state, org, usr, inst },
      GITHUB_INSTALL_TTL_SECONDS,
    );
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', `${this.env.WEB_BASE_URL}${GITHUB_COOKIE_PATH}/setup`);
    url.searchParams.set('state', state);
    return { kind: 'authorize', url: url.toString(), cookie };
  }

  private bindInstallation(
    orgId: string,
    userId: string,
    found: UserInstallation,
  ): Promise<GithubSetupResult> {
    const claims = { org: orgId, usr: userId };
    return this.db.authFlow(async (tx, ctx): Promise<GithubSetupResult> => {
      await ctx.set({
        orgId: claims.org,
        userId: claims.usr,
        lookupInstallation: String(found.id),
      });
      const bound = await tx.githubConnection.findUnique({
        where: { installationId: BigInt(found.id) },
        select: { organizationId: true },
      });
      if (bound !== null && bound.organizationId !== claims.org) return 'already_bound';
      const existing = await tx.githubConnection.findUnique({
        where: { organizationId: claims.org },
        select: { id: true, installationId: true },
      });
      const sameInstallation = existing?.installationId === BigInt(found.id);
      const data = {
        installationId: BigInt(found.id),
        accountLogin: found.accountLogin,
        accountType: found.accountType,
        status: 'ACTIVE' as const,
        connectedById: claims.usr,
        // Otra instalación: el repo elegido y su validación ya no aplican.
        ...(sameInstallation
          ? {}
          : {
              repoId: null,
              repoFullName: null,
              defaultBranch: null,
              lastValidatedSha: null,
              lastValidation: Prisma.DbNull,
              candidateRepoHome: 'HIREMIND' as const,
            }),
      };
      const row =
        existing === null
          ? await tx.githubConnection.create({
              data: { organizationId: claims.org, ...data },
              select: { id: true },
            })
          : await tx.githubConnection.update({
              where: { id: existing.id },
              data,
              select: { id: true },
            });
      await audit(tx, {
        organizationId: claims.org,
        actorId: claims.usr,
        action: 'github.connected',
        targetType: 'GithubConnection',
        targetId: row.id,
        after: {
          installationId: found.id,
          accountLogin: found.accountLogin,
          accountType: found.accountType,
        },
      });
      return 'connected';
    });
  }

  /** Conexión vigente de la empresa (o 409 si no hay o no está ACTIVE). */
  private async requireActive(): Promise<ConnectionRow> {
    if (!this.enabled) throw orgRepoDisabled();
    const row = await this.db.tenant((tx) => this.load(tx));
    if (row === null) throw notFound('No GitHub connection for this organization');
    if (row.status !== 'ACTIVE') throw conflict('The GitHub connection is not active');
    return row;
  }

  async listRepos(page: number): Promise<GithubRepoListResponse> {
    const row = await this.requireActive();
    let result;
    try {
      result = await this.gatewayFor(row).listInstallationRepos(page, GITHUB_REPOS_PAGE_SIZE);
    } catch {
      throw githubUnavailable();
    }
    const selected = row.repoId === null ? null : Number(row.repoId);
    // Si la organización conectada es la de retos de HireMind, sus repos internos no se ofrecen.
    const internalOrg = row.accountLogin.toLowerCase() === this.github.org.toLowerCase();
    const visible = internalOrg
      ? result.repos.filter((r) => !this.isInternal(r.fullName))
      : result.repos;
    return {
      items: visible.slice(0, GITHUB_REPOS_PAGE_SIZE).map((r) => ({
        id: r.id,
        fullName: r.fullName,
        private: r.private,
        defaultBranch: r.defaultBranch,
        selected: r.id === selected,
      })),
      page,
      hasMore: result.hasMore,
    };
  }

  private isInternal(fullName: string): boolean {
    return isInternalRepoName(fullName.split('/')[1] ?? '', this.env.GITHUB_RUNNER_REPO);
  }

  /** Repo de la instalación por id (404 si no lo ve o es interno de HireMind). */
  private async visibleRepo(row: ConnectionRow, repoId: number) {
    const gateway = this.gatewayFor(row);
    let repo;
    try {
      repo = await gateway.getRepoById(repoId);
    } catch {
      throw githubUnavailable();
    }
    const internalOrg = row.accountLogin.toLowerCase() === this.github.org.toLowerCase();
    if (repo === null || (internalOrg && this.isInternal(repo.fullName))) {
      throw notFound('Repository not found for this installation');
    }
    return { gateway, repo };
  }

  // ---------- Biblioteca de plantillas de la empresa ----------

  private templateView(row: {
    id: string;
    repoId: bigint;
    repoFullName: string;
    defaultBranch: string;
    lastValidation: unknown;
    createdAt: Date;
    updatedAt: Date;
  }): GithubTemplate {
    const validation = repoValidationResultSchema.safeParse(row.lastValidation);
    return {
      id: row.id,
      repo: {
        id: Number(row.repoId),
        fullName: row.repoFullName,
        defaultBranch: row.defaultBranch,
      },
      lastValidation: validation.success ? validation.data : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listTemplates(): Promise<GithubTemplateListResponse> {
    const rows = await this.db.tenant((tx) =>
      tx.orgTemplate.findMany({ orderBy: { createdAt: 'asc' }, take: GITHUB_TEMPLATES_MAX }),
    );
    return { items: rows.map((r) => this.templateView(r)), max: GITHUB_TEMPLATES_MAX };
  }

  /** Importa un repo de la organización conectada como plantilla y lo valida (hiremind.yml). */
  async importTemplate(auth: AuthContext, repoId: number): Promise<GithubTemplate> {
    const row = await this.requireActive();
    const { gateway, repo } = await this.visibleRepo(row, repoId);
    let validation: RepoValidationResult;
    try {
      validation = await validateOrgRepo(gateway, repo);
    } catch {
      throw githubUnavailable();
    }
    return this.db.tenant(async (tx) => {
      const existing = await tx.orgTemplate.findUnique({
        where: { organizationId_repoId: { organizationId: auth.orgId, repoId: BigInt(repo.id) } },
        select: { id: true },
      });
      if (existing === null && (await tx.orgTemplate.count()) >= GITHUB_TEMPLATES_MAX) {
        throw conflict('The template library is full');
      }
      const data = {
        repoFullName: repo.fullName,
        defaultBranch: repo.defaultBranch,
        lastValidatedSha: validation.commitSha,
        lastValidation: validation,
      };
      const saved =
        existing === null
          ? await tx.orgTemplate.create({
              data: { organizationId: auth.orgId, repoId: BigInt(repo.id), ...data },
            })
          : await tx.orgTemplate.update({ where: { id: existing.id }, data });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'github.template_imported',
        targetType: 'OrgTemplate',
        targetId: saved.id,
        after: { repoFullName: repo.fullName, valid: validation.ok },
      });
      return this.templateView(saved);
    });
  }

  async revalidateTemplate(auth: AuthContext, id: string): Promise<GithubTemplate> {
    const found = await this.db.tenant((tx) => tx.orgTemplate.findUnique({ where: { id } }));
    if (found === null) throw notFound('Template not found');
    return this.importTemplate(auth, Number(found.repoId));
  }

  async removeTemplate(auth: AuthContext, id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const found = await tx.orgTemplate.findUnique({ where: { id } });
      if (found === null) throw notFound('Template not found');
      await tx.orgTemplate.delete({ where: { id } });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'github.template_removed',
        targetType: 'OrgTemplate',
        targetId: id,
        before: { repoFullName: found.repoFullName },
      });
    });
  }

  /** Elige el repo base y lo valida (hiremind.yml y topes). La validación queda guardada. */
  async selectRepo(auth: AuthContext, repoId: number): Promise<GithubConnection> {
    const row = await this.requireActive();
    const gateway = this.gatewayFor(row);
    let validation: RepoValidationResult;
    let repo;
    try {
      repo = await gateway.getRepoById(repoId);
      if (repo === null) throw notFound('Repository not found for this installation');
      validation = await validateOrgRepo(gateway, repo);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw githubUnavailable();
    }
    const found = repo;
    return this.db.tenant(async (tx) => {
      const updated = await tx.githubConnection.updateMany({
        where: { id: row.id, installationId: row.installationId, status: 'ACTIVE' },
        data: {
          repoId: BigInt(found.id),
          repoFullName: found.fullName,
          defaultBranch: found.defaultBranch,
          lastValidatedSha: validation.commitSha,
          lastValidation: validation,
        },
      });
      if (updated.count !== 1) throw conflict('The GitHub connection changed, try again');
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'github.repo_selected',
        targetType: 'GithubConnection',
        targetId: row.id,
        before: { repoFullName: row.repoFullName },
        after: { repoFullName: found.fullName, valid: validation.ok },
      });
      const current = await this.load(tx);
      if (current === null) throw notFound('No GitHub connection for this organization');
      return toConnectionView(current);
    });
  }

  /**
   * Compatibilidad con clientes viejos: la web anterior todavía llama a este endpoint. El hogar de
   * los repos ya es automático (ver effectiveHome), así que no cambia nada y devuelve la conexión.
   */
  async setHome(auth: AuthContext, home: CandidateRepoHome): Promise<GithubConnection> {
    await this.requireActive();
    this.logger.debug(`Legacy home choice ${home} ignored for ${auth.orgId}`);
    const current = await this.db.tenant((tx) => this.load(tx));
    if (current === null) throw notFound('No GitHub connection for this organization');
    return toConnectionView(current);
  }

  /**
   * Desconecta (la App sigue instalada en GitHub hasta que la empresa la quite). Los repos de
   * candidatos ya creados guardan su instalación y siguen cerrándose al vencer.
   */
  async disconnect(auth: AuthContext): Promise<void> {
    await this.db.tenant(async (tx) => {
      const row = await this.load(tx);
      if (row === null) throw notFound('No GitHub connection for this organization');
      await tx.githubConnection.delete({ where: { id: row.id } });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'github.disconnected',
        targetType: 'GithubConnection',
        targetId: row.id,
        before: { accountLogin: row.accountLogin, repoFullName: row.repoFullName },
      });
    });
  }

  /**
   * Fija el repo para una generación: la HEAD actual de la rama por defecto y su hiremind.yml
   * validado. Si la HEAD cambió desde la última validación, se revalida (y se guarda). 409 si la
   * conexión no está ACTIVE, no hay repo elegido o el repo no es válido.
   */
  async pinForGeneration(templateId?: string): Promise<OrgRepoTemplateSource> {
    const row = await this.requireActive();
    // Por vacante: se asocia una plantilla ya importada de la empresa (su HEAD actual se revalida y
    // se fija en el reto). Sin `templateId` se usa el repo base guardado (clientes viejos).
    if (templateId !== undefined) return this.pinTemplate(row, templateId);
    if (row.repoId === null || row.repoFullName === null || row.defaultBranch === null) {
      throw conflict('Select a repository for the GitHub connection first');
    }
    const repo = { fullName: row.repoFullName, defaultBranch: row.defaultBranch };
    const gateway = this.gatewayFor(row);
    let validation: RepoValidationResult;
    try {
      const head = await gateway.getBranchHead(repo.fullName, repo.defaultBranch);
      const last = repoValidationResultSchema.safeParse(row.lastValidation);
      validation =
        last.success && last.data.ok && last.data.commitSha === head
          ? last.data
          : await validateOrgRepo(gateway, repo, new Date(), head);
    } catch (error) {
      if (error instanceof GitHubError && !error.retryable) {
        throw conflict('The repository is not accessible to the GitHub App');
      }
      throw githubUnavailable();
    }
    if (validation.commitSha !== row.lastValidatedSha) {
      await this.db.tenant((tx) =>
        tx.githubConnection.updateMany({
          where: { id: row.id, repoId: row.repoId },
          data: { lastValidatedSha: validation.commitSha, lastValidation: validation },
        }),
      );
    }
    if (!validation.ok)
      throw conflict('The repository is not valid for HireMind (see hiremind.yml)');
    return {
      kind: 'org_repo',
      connectionId: row.id,
      repoFullName: row.repoFullName,
      repoId: Number(row.repoId),
      commitSha: validation.commitSha,
      runtime: validation.config.runtime,
      config: validation.config,
    };
  }

  private async pinTemplate(
    row: ConnectionRow,
    templateId: string,
  ): Promise<OrgRepoTemplateSource> {
    const template = await this.db.tenant((tx) =>
      tx.orgTemplate.findUnique({ where: { id: templateId } }),
    );
    if (template === null) throw notFound('Template not found');
    const { gateway, repo } = await this.visibleRepo(row, Number(template.repoId));
    let validation: RepoValidationResult;
    try {
      validation = await validateOrgRepo(gateway, repo);
    } catch (error) {
      if (error instanceof GitHubError && !error.retryable) {
        throw conflict('The repository is not accessible to the GitHub App');
      }
      throw githubUnavailable();
    }
    await this.db.tenant((tx) =>
      tx.orgTemplate.updateMany({
        where: { id: template.id },
        data: { lastValidatedSha: validation.commitSha, lastValidation: validation },
      }),
    );
    if (!validation.ok) {
      throw conflict('The repository is not valid for HireMind (see hiremind.yml)');
    }
    return {
      kind: 'org_repo',
      connectionId: row.id,
      repoFullName: repo.fullName,
      repoId: repo.id,
      commitSha: validation.commitSha,
      runtime: validation.config.runtime,
      config: validation.config,
    };
  }

  /** Conexión por id (dentro de la transacción de la empresa), para la generación y el inicio. */
  async activeById(
    tx: Tx,
    connectionId: string,
  ): Promise<{
    installationId: bigint;
    accountLogin: string;
    accountType: string;
    candidateRepoHome: CandidateRepoHome;
  } | null> {
    const row = await tx.githubConnection.findUnique({
      where: { id: connectionId },
      select: {
        installationId: true,
        accountLogin: true,
        accountType: true,
        status: true,
        candidateRepoHome: true,
      },
    });
    return row?.status === 'ACTIVE' ? { ...row, candidateRepoHome: effectiveHome(row) } : null;
  }
}
