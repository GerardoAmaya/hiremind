import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  contractEndpointSchema,
  isOrgRepoConnectEnabled,
  jobRepoViewSchema,
  VACANCY_FILE_MAX_BYTES,
  VACANCY_FILES_MAX,
  type VacancyFileResponse,
  type VacancyFilesResponse,
  userStorySchema,
  type ApiEnv,
  type JobRepoErrorCode,
  type JobRepoView,
} from '@hiremind/shared';
import { challengeTemplateSourceSchema } from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../../audit/audit.js';
import type { AuthContext } from '../../auth/guards.js';
import { conflict, notFound } from '../../common/api-error.js';
import { API_ENV } from '../../config.js';
import { DbService } from '../../db/db.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { renderChallengeMarkdown } from '../challenge-markdown.js';
import { GitHubError, isRepoTemplate, REPO_FULL_NAME } from '../github/github.gateway.js';
import { buildInitialTree, InitialTreeSources, treeDigest } from '../initial-tree.js';
import { GithubConnectionService } from '../org-repo/github-connection.service.js';
import { OrgRepoSnapshotService } from '../org-repo/org-repo-snapshot.service.js';
import { SnapshotError, type SnapshotEntry } from '../org-repo/tarball.js';
import { vacancyRepoName } from './job-repo-name.js';

const storedTreeSchema = z.object({
  truncated: z.boolean(),
  files: z.array(z.object({ path: z.string(), size: z.number(), content: z.string() })),
});
type StoredTree = z.infer<typeof storedTreeSchema>;

/** Árbol para el visor: solo texto, hasta VACANCY_FILES_MAX archivos de VACANCY_FILE_MAX_BYTES. */
function storedTree(files: readonly { path: string; content: Buffer }[]): StoredTree {
  const text = files.filter((f) => !f.content.includes(0));
  return {
    truncated: text.length > VACANCY_FILES_MAX,
    files: text.slice(0, VACANCY_FILES_MAX).map((f) => ({
      path: f.path,
      size: f.content.length,
      content: f.content.subarray(0, VACANCY_FILE_MAX_BYTES).toString('utf8'),
    })),
  };
}

const storiesSchema = z.array(userStorySchema);
const contractSchema = z.array(contractEndpointSchema);

/** Vista del repo de la vacante para el reclutador (null si no hay o si el nombre guardado no valida). */
export function jobRepoView(
  row: {
    status: 'PENDING' | 'SYNCED' | 'FAILED';
    owner: string;
    name: string;
    errorCode: string | null;
    lastSyncedAt: Date | null;
    lastSyncedSha: string | null;
  } | null,
): JobRepoView | null {
  if (row === null) return null;
  const fullName = `${row.owner}/${row.name}`;
  if (!REPO_FULL_NAME.test(fullName)) return null;
  const parsed = jobRepoViewSchema.safeParse({
    status: row.status,
    fullName,
    errorCode: row.errorCode,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    lastSyncedSha: row.lastSyncedSha,
  });
  return parsed.success ? parsed.data : null;
}

/** Código controlado de un fallo: nunca el mensaje de GitHub. */
function errorCodeOf(error: unknown, stage: 'template' | 'content' | 'push'): JobRepoErrorCode {
  if (error instanceof SnapshotError) return 'content_unavailable';
  if (error instanceof GitHubError) {
    if (error.retryable) return 'github_unavailable';
    return stage === 'template' ? 'template_unavailable' : 'github_denied';
  }
  return 'internal';
}

type Outcome = 'skipped' | 'unchanged' | 'synced' | 'failed';

/**
 * Repositorio de la vacante en la organización de GitHub de la empresa. Con una conexión ACTIVE
 * (cuenta de organización), cuando el reto de código queda validado o publicado se crea (o se
 * actualiza con un commit nuevo) UN repo privado por vacante con el árbol inicial del candidato
 * (ver buildInitialTree). Un fallo se guarda con un código controlado y NUNCA bloquea publicar el
 * reto ni iniciar entrevistas. Solo usa el token de la instalación de la propia empresa.
 */
@Injectable()
export class JobRepoService {
  private readonly logger = new Logger('JobRepo');

  constructor(
    private readonly db: DbService,
    private readonly connections: GithubConnectionService,
    private readonly sources: InitialTreeSources,
    private readonly snapshots: OrgRepoSnapshotService,
    private readonly storage: StorageService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Sincroniza sin lanzar jamás (se llama tras validar/publicar el reto). */
  async syncQuietly(orgId: string, jobId: string, actorId: string | null): Promise<void> {
    try {
      await this.run(orgId, jobId, actorId);
    } catch (error) {
      this.logger.warn(
        `Vacancy repository sync failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }
  }

  /** Tras el resultado de una corrida del runner: si el reto quedó validado, sincroniza su vacante. */
  async syncAfterRun(orgId: string, runId: string): Promise<void> {
    try {
      const jobId = await this.db.asOrg(orgId, async (tx) => {
        const run = await tx.challengeRun.findUnique({
          where: { id: runId },
          select: { challenge: { select: { jobId: true } } },
        });
        return run?.challenge.jobId ?? null;
      });
      if (jobId !== null) await this.syncQuietly(orgId, jobId, null);
    } catch (error) {
      this.logger.warn(`Vacancy repository sync failed (${errorName(error)})`);
    }
  }

  private async loadTree(orgId: string, jobId: string): Promise<StoredTree> {
    const row = await this.db.tenant((tx) =>
      tx.jobRepository.findUnique({
        where: { organizationId_jobId: { organizationId: orgId, jobId } },
        select: { treeKey: true },
      }),
    );
    // 404 si la vacante no es de la empresa (RLS) o aún no hay repo publicado.
    if (row?.treeKey == null) throw notFound('Vacancy repository not found');
    try {
      const parsed = storedTreeSchema.safeParse(
        JSON.parse(Buffer.from(await this.storage.get(row.treeKey)).toString('utf8')),
      );
      if (parsed.success) return parsed.data;
    } catch {
      // cae al 404 de abajo
    }
    throw notFound('Vacancy repository not found');
  }

  /** Lista de archivos que ve el candidato y el README, desde la copia guardada (no GitHub). */
  async files(auth: AuthContext, jobId: string): Promise<VacancyFilesResponse> {
    const tree = await this.loadTree(auth.orgId, jobId);
    const readme = tree.files.find((f) => f.path === 'CHALLENGE.md');
    return {
      files: tree.files.map((f) => ({ path: f.path, size: f.size })),
      truncated: tree.truncated,
      readme: readme?.content ?? null,
    };
  }

  /** Contenido de UN archivo del árbol guardado; la ruta debe existir en él (lista blanca). */
  async file(auth: AuthContext, jobId: string, path: string): Promise<VacancyFileResponse> {
    const tree = await this.loadTree(auth.orgId, jobId);
    const found = tree.files.find((f) => f.path === path);
    if (found === undefined) throw notFound('File not found');
    return {
      path: found.path,
      content: found.content,
      truncated: found.size > found.content.length,
    };
  }

  /** Reintento manual  /** Reintento manual del reclutador. 404 si la vacante no es de su empresa; 409 si no aplica. */
  async retry(auth: AuthContext, jobId: string): Promise<JobRepoView> {
    const exists = await this.db.tenant((tx) =>
      tx.job.findUnique({ where: { id: jobId }, select: { id: true } }),
    );
    if (exists === null) throw notFound('Job not found');
    const outcome = await this.run(auth.orgId, jobId, auth.userId);
    if (outcome === 'skipped') {
      throw conflict('The vacancy repository is not available for this job');
    }
    const row = await this.db.tenant((tx) =>
      tx.jobRepository.findUnique({
        where: { organizationId_jobId: { organizationId: auth.orgId, jobId } },
        select: viewSelect,
      }),
    );
    const view = jobRepoView(row);
    if (view === null) throw notFound('Vacancy repository not found');
    return view;
  }

  private async run(orgId: string, jobId: string, actorId: string | null): Promise<Outcome> {
    if (!isOrgRepoConnectEnabled(this.env)) return 'skipped';
    const plan = await this.plan(orgId, jobId);
    if (plan === null) return 'skipped';

    const failWith = async (code: JobRepoErrorCode): Promise<Outcome> => {
      await this.db.asOrg(orgId, (tx) =>
        tx.jobRepository.updateMany({
          where: { organizationId: orgId, jobId },
          data: { status: 'FAILED', errorCode: code },
        }),
      );
      return 'failed';
    };

    let base: SnapshotEntry[];
    try {
      base =
        plan.source.kind === 'builtin'
          ? await this.sources.templateFiles(plan.template)
          : await this.snapshots.load({
              installationId: plan.installationId,
              owner: plan.owner,
              repoFullName: plan.source.repoFullName,
              commitSha: plan.source.commitSha,
            });
    } catch (error) {
      this.logger.warn(`Vacancy repository base unavailable (${errorName(error)})`);
      return failWith(errorCodeOf(error, plan.source.kind === 'builtin' ? 'template' : 'content'));
    }

    let files;
    try {
      const overlay =
        plan.appBundleKey === null ? [] : await this.sources.appBundle(plan.appBundleKey);
      files = buildInitialTree({
        base,
        ...(plan.source.kind === 'org_repo' ? { config: plan.source.config } : {}),
        overlay,
        challengeMarkdown: renderChallengeMarkdown({ ...plan.markdown, deadlineAt: null }),
      });
    } catch (error) {
      this.logger.warn(`Vacancy repository tree failed (${errorName(error)})`);
      return failWith('content_unavailable');
    }

    const digest = treeDigest(files);
    if (plan.synced && plan.contentHash === digest) return 'unchanged';

    try {
      const gateway = this.connections.gatewayFor({
        installationId: BigInt(plan.installationId),
        accountLogin: plan.owner,
      });
      const created = await gateway.createRepo(plan.name);
      const sha = await gateway.pushSnapshot(
        created.fullName,
        created.defaultBranch,
        files,
        'chore: sync the vacancy repository',
      );
      // Copia del árbol (solo texto, con topes) para el visor de solo lectura: se sirve de aquí,
      // nunca de GitHub al mirar. Es el mismo árbol que se publicó, sin nada oculto.
      const treeKey = `${orgId}/vacancy-repo/${jobId}.json`;
      await this.storage.put({
        key: treeKey,
        body: Buffer.from(JSON.stringify(storedTree(files)), 'utf8'),
        contentType: 'application/json',
      });
      await this.db.asOrg(orgId, async (tx) => {
        await tx.jobRepository.updateMany({
          where: { organizationId: orgId, jobId },
          data: {
            treeKey,
            status: 'SYNCED',
            errorCode: null,
            repoId: created.id === undefined ? null : BigInt(created.id),
            lastSyncedSha: sha,
            contentHash: digest,
            lastSyncedAt: new Date(),
          },
        });
        const row = await tx.jobRepository.findUnique({
          where: { organizationId_jobId: { organizationId: orgId, jobId } },
          select: { id: true },
        });
        await audit(tx, {
          organizationId: orgId,
          actorId,
          action: plan.created ? 'github.vacancy_repo_created' : 'github.vacancy_repo_updated',
          targetType: 'JobRepository',
          ...(row === null ? {} : { targetId: row.id }),
          after: { jobId, repo: `${plan.owner}/${plan.name}`, files: files.length },
        });
      });
      return 'synced';
    } catch (error) {
      this.logger.warn(`Vacancy repository push failed (${errorName(error)})`);
      return failWith(errorCodeOf(error, 'push'));
    }
  }

  /** Lee lo necesario y deja la fila lista (PENDING) o devuelve null si no corresponde crear repo. */
  private plan(orgId: string, jobId: string) {
    return this.db.asOrg(orgId, async (tx) => {
      const job = await tx.job.findUnique({
        where: { id: jobId },
        select: {
          title: true,
          language: true,
          challengeMinutes: true,
          aiAllowed: true,
          evaluationMode: true,
          challenge: {
            select: {
              type: true,
              template: true,
              templateKey: true,
              status: true,
              templateSource: true,
              title: true,
              businessContext: true,
              stories: true,
              contract: true,
            },
          },
        },
      });
      const challenge = job?.challenge;
      if (job === null || job.evaluationMode !== 'CHALLENGE' || !challenge) return null;
      if (challenge.type !== 'CODE' || !isRepoTemplate(challenge.template)) return null;
      if (challenge.status !== 'READY_FOR_REVIEW' && challenge.status !== 'PUBLISHED') return null;
      const connection = await tx.githubConnection.findFirst({
        select: { installationId: true, accountLogin: true, accountType: true, status: true },
      });
      // Sin conexión activa de organización no hay repo de vacante: nada cambia.
      if (connection?.status !== 'ACTIVE' || connection.accountType !== 'Organization') {
        return null;
      }
      const source = challengeTemplateSourceSchema.safeParse(challenge.templateSource);
      const stories = storiesSchema.safeParse(challenge.stories);
      const contract = contractSchema.safeParse(challenge.contract);
      if (!source.success || !stories.success || !contract.success || challenge.title === null) {
        return null;
      }
      const qa = challenge.template === 'QA';
      if (qa && challenge.templateKey === null) return null;
      const existing = await tx.jobRepository.findUnique({
        where: { organizationId_jobId: { organizationId: orgId, jobId } },
        select: { id: true, name: true, installationId: true, status: true, contentHash: true },
      });
      const sameInstallation = existing?.installationId === connection.installationId;
      const name = existing?.name ?? vacancyRepoName(job.title, jobId);
      if (existing === null) {
        await tx.jobRepository.create({
          data: {
            organizationId: orgId,
            jobId,
            installationId: connection.installationId,
            owner: connection.accountLogin,
            name,
          },
        });
      } else if (!sameInstallation) {
        // Otra organización conectada: el repo anterior ya no aplica; se crea uno nuevo en la actual.
        await tx.jobRepository.update({
          where: { id: existing.id },
          data: {
            installationId: connection.installationId,
            owner: connection.accountLogin,
            status: 'PENDING',
            repoId: null,
            lastSyncedSha: null,
            contentHash: null,
            lastSyncedAt: null,
            errorCode: null,
          },
        });
      }
      return {
        template: challenge.template,
        source: source.data,
        installationId: Number(connection.installationId),
        owner: connection.accountLogin,
        name,
        created: existing === null || !sameInstallation || existing.contentHash === null,
        synced: existing !== null && sameInstallation && existing.status === 'SYNCED',
        contentHash: existing !== null && sameInstallation ? existing.contentHash : null,
        appBundleKey: qa ? challenge.templateKey : null,
        markdown: {
          language: job.language,
          title: challenge.title,
          businessContext: challenge.businessContext ?? '',
          stories: stories.data,
          contract: contract.data,
          durationMinutes: job.challengeMinutes,
          aiAllowed: job.aiAllowed,
          kind: qa ? ('qa' as const) : ('code' as const),
        },
      };
    });
  }
}

const viewSelect = {
  status: true,
  owner: true,
  name: true,
  errorCode: true,
  lastSyncedAt: true,
  lastSyncedSha: true,
} as const;

export { viewSelect as jobRepoViewSelect };

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}
