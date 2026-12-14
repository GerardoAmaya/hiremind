import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  assertTransition,
  CANDIDATE_DELIVERY_BRANCH,
  challengeTemplateSourceSchema,
  closeChallengeJobSchema,
  contractEndpointSchema,
  userStorySchema,
  type CandidateChallenge,
  type ChallengeTemplateKey,
  type CloseChallengeJob,
  type GeneratedFile,
  type HiremindConfig,
} from '@hiremind/shared';
import { decodeBundle } from '@hiremind/shared/node';
import { z } from 'zod';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import type { CandidateClaims } from '../auth/token.service.js';
import { loadInterviewForSession } from '../candidate-portal/candidate-portal.service.js';
import { ApiError, conflict, notFound, unauthorized } from '../common/api-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';
import { CandidateDeliverableService } from './candidate-deliverable.service.js';
import { GradingService } from '../grading/grading.service.js';
import { candidateChallengeStatus, deliveryRef, pushCutoff } from './candidate-challenge-state.js';
import { renderChallengeMarkdown } from './challenge-markdown.js';
import {
  candidateRepoName,
  GitHubError,
  GitHubGateway,
  resolveTemplateRepo,
} from './github/github.gateway.js';
import { effectiveHome, GithubConnectionService } from './org-repo/github-connection.service.js';
import {
  OrgRepoSnapshotService,
  type SnapshotSource,
} from './org-repo/org-repo-snapshot.service.js';
import { buildInitialTree, InitialTreeSources } from './initial-tree.js';

export const CLOSE_CHALLENGE_JOB = 'close_challenge';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/close-challenge. */
export const CLOSE_CHALLENGE_ROUTE = 'close-challenge';
export const CLOSE_CHALLENGE_ATTEMPTS = 5;
/** Pushes que se muestran al candidato (los más recientes). */
const PUSHES_SHOWN = 100;

/** Cierre de un reto CODE (repo del candidato). */
export type RepoCloseJob = Extract<CloseChallengeJob, { candidateRepoId: string }>;

const storiesSchema = z.array(userStorySchema);
const contractSchema = z.array(contractEndpointSchema);

const githubUnavailable = () =>
  new ApiError(503, 'internal', 'GitHub is not available right now, try again in a moment');
const invalidSession = () => unauthorized('Invalid or expired session');

const repoSelect = {
  id: true,
  organizationId: true,
  interviewId: true,
  roundId: true,
  githubUsername: true,
  repoFullName: true,
  repoUrl: true,
  defaultBranch: true,
  deliveryBranch: true,
  baseSha: true,
  installationId: true,
  owner: true,
  startedAt: true,
  deadlineAt: true,
  writeRevokedAt: true,
  submittedAt: true,
  submittedSha: true,
} as const;

/**
 * SHA que cuenta como entrega: el del último push a tiempo a la rama por defecto (por hora de
 * RECEPCIÓN del webhook), sin contar el commit de la App con CHALLENGE.md. null si no hubo.
 */
export async function latestOnTimeSha(
  tx: Tx,
  repo: {
    id: string;
    defaultBranch: string | null;
    deliveryBranch: string | null;
    baseSha: string | null;
  },
): Promise<string | null> {
  const push = await tx.pushEvent.findFirst({
    where: {
      candidateRepoId: repo.id,
      late: false,
      ref: deliveryRef(repo),
      ...(repo.baseSha === null ? {} : { sha: { not: repo.baseSha } }),
    },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    select: { sha: true },
  });
  return push?.sha ?? null;
}

/** Bloquea el repo del candidato: webhook, entrega y cierre se serializan aquí. */
export async function lockCandidateRepo(tx: Tx, repoId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "CandidateRepo" WHERE "id" = ${repoId}::uuid FOR UPDATE`;
}

/** Vista del candidato. Las HUs y el contrato solo se muestran con el reloj corriendo. */
async function loadView(tx: Tx, interviewId: string): Promise<CandidateChallenge | null> {
  const interview = await tx.interview.findUniqueOrThrow({
    where: { id: interviewId },
    select: {
      status: true,
      job: {
        select: {
          language: true,
          challengeMinutes: true,
          aiAllowed: true,
          challenge: {
            select: {
              type: true,
              status: true,
              title: true,
              businessContext: true,
              stories: true,
              contract: true,
            },
          },
        },
      },
    },
  });
  const challenge = interview.job.challenge;
  // Los retos DELIVERABLE (F4.5) usan /v1/candidate/deliverable.
  if (challenge?.type !== 'CODE') return null;
  const [behavioral, repo] = await Promise.all([
    tx.round.findUnique({
      where: { interviewId_type: { interviewId, type: 'BEHAVIORAL' } },
      select: { status: true },
    }),
    tx.candidateRepo.findUnique({ where: { interviewId }, select: repoSelect }),
  ]);
  const status = candidateChallengeStatus({
    challengeStatus: challenge.status,
    behavioralStatus: behavioral?.status ?? null,
    interviewStatus: interview.status,
    repo,
  });
  const pushes =
    repo === null
      ? []
      : await tx.pushEvent.findMany({
          where: { candidateRepoId: repo.id },
          orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
          take: PUSHES_SHOWN,
          select: { sha: true, receivedAt: true, late: true, commitCount: true },
        });
  const running = status === 'IN_PROGRESS' || status === 'SUBMITTED';
  const stories = storiesSchema.safeParse(challenge.stories);
  const contract = contractSchema.safeParse(challenge.contract);
  return {
    status,
    language: interview.job.language,
    durationMinutes: interview.job.challengeMinutes,
    aiAllowed: interview.job.aiAllowed,
    title: status === 'LOCKED' ? null : challenge.title,
    businessContext: status === 'LOCKED' ? null : challenge.businessContext,
    stories: running && stories.success ? stories.data : [],
    contract: running && contract.success ? contract.data : [],
    githubUsername: repo?.githubUsername ?? null,
    repoUrl: repo?.startedAt != null ? repo.repoUrl : null,
    deliveryBranch: repo?.deliveryBranch ?? null,
    startedAt: repo?.startedAt?.toISOString() ?? null,
    deadlineAt: repo?.deadlineAt?.toISOString() ?? null,
    submittedAt: repo?.submittedAt?.toISOString() ?? null,
    submittedSha: repo?.submittedSha ?? null,
    pushes: pushes.reverse().map((p) => ({
      sha: p.sha,
      receivedAt: p.receivedAt.toISOString(),
      late: p.late,
      commitCount: p.commitCount,
    })),
  };
}

/**
 * F4.6: repo del candidato armado con el snapshot del repo de la empresa (sin historial). `home`
 * decide dónde vive: HIREMIND = organización de retos (instalación por defecto); ORG = la
 * organización de la empresa (su instalación). En ORG el código nunca pasa por la de HireMind.
 */
interface OrgRepoStart {
  snapshot: SnapshotSource;
  home: 'HIREMIND' | 'ORG';
  /** Reto propio nivel 2: carpeta de tests ocultos que se quita del snapshot (hiremind.yml). */
  config: Pick<HiremindConfig, 'hidden_tests'>;
}

interface StartPlan {
  repoId: string;
  repoName: string;
  username: string;
  /** Repo plantilla curado (builtin); null en retos org_repo. */
  templateRepo: string | null;
  /** Plantilla del reto: base del árbol cuando el repo se crea en la organización de la empresa. */
  template: ChallengeTemplateKey;
  orgRepo: OrgRepoStart | null;
  /** Instalación y owner del repo del candidato (null = organización de retos). */
  repoInstallationId: number | null;
  repoOwner: string;
  /** QA (F4.5): paquete en R2 con la app y TODAS sus fallas, que se sube al repo del candidato. */
  appBundleKey: string | null;
  minutes: number;
  /** Rama de entrega del repo (null = repo anterior: cuenta la rama por defecto). */
  deliveryBranch: string | null;
  markdown: Omit<Parameters<typeof renderChallengeMarkdown>[0], 'deadlineAt'>;
}

/**
 * Reto del candidato (F4): registro del usuario de GitHub, inicio (repo privado desde la
 * plantilla + CHALLENGE.md + invitación con push), entrega y cierre al vencer el plazo.
 * El reloj y el corte anti-trampa usan solo horas del servidor.
 */
@Injectable()
export class CandidateChallengeService implements OnModuleInit {
  private readonly logger = new Logger('CandidateChallenge');

  constructor(
    private readonly db: DbService,
    private readonly github: GitHubGateway,
    private readonly queue: JobQueue,
    private readonly storage: StorageService,
    private readonly deliverables: CandidateDeliverableService,
    private readonly grading: GradingService,
    private readonly connections: GithubConnectionService,
    private readonly snapshots: OrgRepoSnapshotService,
    private readonly treeSources: InitialTreeSources,
    private readonly policy: OrgPolicyService,
  ) {}

  /** Gateway del repo del candidato: el de la empresa si vive en su organización (F4.6). */
  private repoGateway(repo: { installationId: bigint | number | null; owner: string | null }) {
    if (repo.installationId === null || repo.owner === null) return this.github;
    return this.github.forInstallation(Number(repo.installationId), repo.owner);
  }

  onModuleInit(): void {
    this.queue.register<CloseChallengeJob>({
      name: CLOSE_CHALLENGE_JOB,
      route: CLOSE_CHALLENGE_ROUTE,
      schema: closeChallengeJobSchema,
      attempts: CLOSE_CHALLENGE_ATTEMPTS,
      // Mismo job para los dos tipos: CODE (repo) y DELIVERABLE (F4.5, entregable en la plataforma).
      handle: (job) => ('deliverableId' in job ? this.deliverables.close(job) : this.close(job)),
      isRetryable: (error) => !(error instanceof GitHubError) || error.retryable,
      // Sin poder quitar la escritura, la entrega se cierra igual: los pushes posteriores al
      // plazo ya quedan como tardíos y no cuentan.
      onFailure: (job) =>
        'deliverableId' in job ? this.deliverables.close(job) : this.finalize(job, false),
    });
  }

  async view(claims: CandidateClaims): Promise<CandidateChallenge> {
    const result = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      const view = await loadView(tx, interview.id);
      const overdue = await tx.candidateRepo.findUnique({
        where: { interviewId: interview.id },
        select: { id: true, deadlineAt: true, writeRevokedAt: true },
      });
      return { view, overdue };
    });
    if (result.view === null) throw notFound('No challenge for this interview yet');
    // Red de seguridad: si el cierre programado se perdió (reinicio local), se reencola.
    const { overdue } = result;
    if (
      overdue?.deadlineAt != null &&
      overdue.writeRevokedAt === null &&
      overdue.deadlineAt < new Date()
    ) {
      await this.enqueueClose(claims.orgId, overdue.id).catch(() => undefined);
    }
    return result.view;
  }

  /** Registra (o cambia) el usuario de GitHub. Solo antes de iniciar. */
  async registerGithub(claims: CandidateClaims, username: string): Promise<CandidateChallenge> {
    await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      await this.assertNotStarted(tx, interview.id);
    });
    let user;
    try {
      user = await this.github.getUser(username);
    } catch {
      throw githubUnavailable();
    }
    if (user === null) {
      throw new ApiError(422, 'validation_failed', 'That GitHub user does not exist');
    }
    const login = user.login;
    const view = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      const challengeId = await this.assertNotStarted(tx, interview.id);
      await tx.round.createMany({
        data: [{ organizationId: claims.orgId, interviewId: interview.id, type: 'CHALLENGE' }],
        skipDuplicates: true,
      });
      const round = await tx.round.findUniqueOrThrow({
        where: { interviewId_type: { interviewId: interview.id, type: 'CHALLENGE' } },
        select: { id: true },
      });
      await tx.candidateRepo.createMany({
        data: [
          {
            organizationId: claims.orgId,
            interviewId: interview.id,
            roundId: round.id,
            challengeId,
            githubUsername: login,
          },
        ],
        skipDuplicates: true,
      });
      const updated = await tx.candidateRepo.updateMany({
        where: { interviewId: interview.id, repoFullName: null, startedAt: null },
        data: { githubUsername: login },
      });
      if (updated.count !== 1) throw conflict('The challenge has already started');
      await audit(tx, {
        organizationId: claims.orgId,
        actorId: null,
        action: 'challenge.github_registered',
        targetType: 'Interview',
        targetId: interview.id,
      });
      return loadView(tx, interview.id);
    });
    if (view === null) throw notFound('No challenge for this interview yet');
    return view;
  }

  /**
   * Inicio (idempotente): reclama un nombre de repo, crea el repo desde la plantilla, sube
   * CHALLENGE.md, invita al candidato y solo entonces arranca el reloj. Un inicio a medias se
   * retoma con el mismo nombre (todas las operaciones de GitHub son idempotentes).
   */
  async start(claims: CandidateClaims): Promise<CandidateChallenge> {
    // F8: sin efectos en GitHub desde una demo (ni repos ni invitaciones reales).
    await this.policy.assertNotDemo(claims.orgId);
    const plan = await this.db.asOrg(claims.orgId, async (tx): Promise<StartPlan | null> => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      const row = await tx.interview.findUniqueOrThrow({
        where: { id: interview.id },
        select: {
          status: true,
          job: {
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
          },
        },
      });
      const challenge = row.job.challenge;
      // Modo TECHNICAL_INTERVIEW: la vacante no tiene reto (aunque alguien haya generado uno).
      if (row.job.evaluationMode !== 'CHALLENGE') throw conflict('This job has no challenge');
      if (challenge?.type !== 'CODE') throw notFound('No challenge for this interview yet');
      const repo = await tx.candidateRepo.findUnique({
        where: { interviewId: interview.id },
        select: repoSelect,
      });
      if (repo?.startedAt != null) return null;
      if (repo?.githubUsername == null) throw conflict('Register your GitHub user first');
      await lockCandidateRepo(tx, repo.id);
      const behavioral = await tx.round.findUnique({
        where: { interviewId_type: { interviewId: interview.id, type: 'BEHAVIORAL' } },
        select: { status: true },
      });
      const status = candidateChallengeStatus({
        challengeStatus: challenge.status,
        behavioralStatus: behavioral?.status ?? null,
        interviewStatus: row.status,
        repo,
      });
      if (status !== 'READY') throw conflict('The challenge cannot be started yet');

      // F4.6: retos sobre el repo de la empresa. La conexión debe seguir activa y decide dónde vive
      // el repo del candidato (se fija al reclamar el nombre y no cambia en los reintentos).
      const source = challengeTemplateSourceSchema.parse(challenge.templateSource);
      let orgRepo: OrgRepoStart | null = null;
      let repoInstallationId: number | null =
        repo.installationId === null ? null : Number(repo.installationId);
      let repoOwner = repo.owner ?? this.github.org;
      if (source.kind === 'org_repo') {
        const connection = await this.connections.activeById(tx, source.connectionId);
        if (connection === null) {
          throw conflict('The company repository for this challenge is not available');
        }
        const home = connection.candidateRepoHome;
        orgRepo = {
          home,
          config: source.config,
          snapshot: {
            installationId: Number(connection.installationId),
            owner: connection.accountLogin,
            repoFullName: source.repoFullName,
            commitSha: source.commitSha,
          },
        };
        if (repo.repoFullName === null) {
          repoInstallationId = home === 'ORG' ? Number(connection.installationId) : null;
          repoOwner = home === 'ORG' ? connection.accountLogin : this.github.org;
        }
      } else if (repo.repoFullName === null) {
        // Hogar automático: con la conexión ACTIVE de una organización, el repo nuevo del candidato
        // vive en la organización de la empresa; si no, en la de HireMind. Los repos ya reclamados
        // (entrevistas en curso) conservan su ubicación: este bloque solo corre al reclamar.
        const company = await tx.githubConnection.findFirst({
          select: { installationId: true, accountLogin: true, accountType: true, status: true },
        });
        if (company !== null && effectiveHome(company) === 'ORG') {
          repoInstallationId = Number(company.installationId);
          repoOwner = company.accountLogin;
        }
      }

      // Reclamo del nombre (una sola vez): los reintentos usan el mismo repo.
      const deliveryBranch =
        repo.repoFullName === null ? CANDIDATE_DELIVERY_BRANCH : repo.deliveryBranch;
      let repoName = repo.repoFullName?.split('/')[1];
      if (repoName === undefined) {
        repoName = candidateRepoName(row.job.title);
        await tx.candidateRepo.update({
          where: { id: repo.id },
          data: {
            // Repos nuevos: se entrega en `solution`; el marcador queda fijo desde aquí.
            deliveryBranch: CANDIDATE_DELIVERY_BRANCH,
            repoFullName: `${repoOwner}/${repoName}`.toLowerCase(),
            installationId: repoInstallationId === null ? null : BigInt(repoInstallationId),
            owner: repoInstallationId === null ? null : repoOwner,
          },
        });
      }
      const stories = storiesSchema.safeParse(challenge.stories);
      const contract = contractSchema.safeParse(challenge.contract);
      const qa = challenge.template === 'QA';
      if (
        !stories.success ||
        !contract.success ||
        challenge.title === null ||
        (qa && challenge.templateKey === null)
      ) {
        throw conflict('The challenge content is not available');
      }
      return {
        repoId: repo.id,
        repoName,
        username: repo.githubUsername,
        templateRepo: orgRepo === null ? resolveTemplateRepo(challenge, this.github.org) : null,
        template: challenge.template,
        orgRepo,
        repoInstallationId,
        repoOwner,
        appBundleKey: qa ? challenge.templateKey : null,
        minutes: row.job.challengeMinutes,
        deliveryBranch,
        markdown: {
          deliveryBranch,
          language: row.job.language,
          title: challenge.title,
          businessContext: challenge.businessContext ?? '',
          stories: stories.data,
          contract: contract.data,
          durationMinutes: row.job.challengeMinutes,
          aiAllowed: row.job.aiAllowed,
          kind: qa ? 'qa' : 'code',
        },
      };
    });

    if (plan !== null) await this.provisionAndStart(claims, plan);
    return this.view(claims);
  }

  private async provisionAndStart(claims: CandidateClaims, plan: StartPlan): Promise<void> {
    let created;
    let baseSha: string;
    let startedAt: Date;
    let deadlineAt: Date;
    try {
      if (plan.orgRepo !== null) {
        ({ created, baseSha, startedAt, deadlineAt } = await this.provisionOrgRepo(
          plan,
          plan.orgRepo,
        ));
      } else if (plan.repoInstallationId !== null) {
        ({ created, baseSha, startedAt, deadlineAt } = await this.provisionBuiltinInOrg(plan));
      } else {
        if (plan.templateRepo === null) throw new GitHubError('no_template_repo', false);
        // QA: la app con fallas sale de R2 (nunca la referencia, la lista de fallas ni los tests).
        const appFiles =
          plan.appBundleKey === null ? null : await this.loadAppBundle(plan.appBundleKey);
        created = await this.github.createRepoFromTemplate(plan.templateRepo, plan.repoName, true);
        startedAt = new Date();
        deadlineAt = new Date(startedAt.getTime() + plan.minutes * 60_000);
        const markdown = renderChallengeMarkdown({ ...plan.markdown, deadlineAt });
        // QA: app + CHALLENGE.md en un solo commit de la App (baseSha), que nunca cuenta como entrega.
        baseSha =
          appFiles === null
            ? await this.github.putFile(
                created.fullName,
                'CHALLENGE.md',
                markdown,
                'docs: add CHALLENGE.md',
              )
            : await this.github.commitFiles(
                created.fullName,
                created.defaultBranch,
                [...appFiles, { path: 'CHALLENGE.md', content: markdown }],
                'chore: add the app under test and CHALLENGE.md',
              );
        await this.github.addCollaborator(created.fullName, plan.username, 'push');
      }
    } catch (error) {
      this.logger.warn(
        `Could not provision the candidate repo (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
      throw githubUnavailable();
    }

    // La rama de entrega nace en el commit base: el candidato solo la baja, commitea y abre el PR.
    // Mejor esfuerzo: si falla, el repo se crea igual y la rama que cree con ese nombre cuenta igual.
    if (plan.deliveryBranch !== null) {
      try {
        await this.repoGateway({
          installationId: plan.repoInstallationId,
          owner: plan.repoInstallationId === null ? null : plan.repoOwner,
        }).ensureBranch(created.fullName, plan.deliveryBranch, baseSha);
      } catch (error) {
        this.logger.warn(
          `Delivery branch not created (${error instanceof GitHubError ? error.reason.slice(0, 40) : 'unknown'})`,
        );
      }
    }

    const started = await this.db.asOrg(claims.orgId, async (tx) => {
      await lockCandidateRepo(tx, plan.repoId);
      const updated = await tx.candidateRepo.updateMany({
        where: { id: plan.repoId, startedAt: null },
        data: {
          startedAt,
          deadlineAt,
          repoUrl: created.htmlUrl,
          defaultBranch: created.defaultBranch,
          baseSha,
          ...(created.id === undefined ? {} : { repoId: BigInt(created.id) }),
        },
      });
      // Otro inicio concurrente ganó: ya arrancó el reloj.
      if (updated.count !== 1) return false;
      const repo = await tx.candidateRepo.findUniqueOrThrow({
        where: { id: plan.repoId },
        select: { roundId: true, interviewId: true },
      });
      await tx.round.updateMany({
        where: { id: repo.roundId, status: 'PENDING' },
        data: { status: 'IN_PROGRESS', startedAt },
      });
      assertTransition('BEHAVIORAL', 'CHALLENGE');
      const moved = await tx.interview.updateMany({
        where: {
          id: repo.interviewId,
          status: 'BEHAVIORAL',
          // Una vacante en modo TECHNICAL_INTERVIEW nunca tiene reto.
          job: { evaluationMode: 'CHALLENGE' },
        },
        data: { status: 'CHALLENGE' },
      });
      if (moved.count !== 1)
        throw conflict('The interview is not in a state that allows this action');
      await audit(tx, {
        organizationId: claims.orgId,
        actorId: null,
        action: 'challenge.started',
        targetType: 'Interview',
        targetId: repo.interviewId,
        before: { status: 'BEHAVIORAL' },
        after: { status: 'CHALLENGE', deadlineAt: deadlineAt.toISOString() },
      });
      return true;
    });
    if (started) {
      await this.enqueueClose(claims.orgId, plan.repoId, deadlineAt);
      // Después del commit base (una protección antes bloquearía el reintento del push forzado).
      if (plan.deliveryBranch !== null) {
        await this.protectMain(plan, created.fullName, created.defaultBranch);
      }
    }
  }

  /**
   * Mejor esfuerzo: proteger `main` (solo por PR). Los repos privados de una organización gratuita
   * no admiten ramas protegidas y la App puede no tener el permiso de administración: cualquier
   * rechazo (403/404/422...) se registra sin secretos y el inicio del reto sigue. La garantía real
   * es nuestra: los pushes a `main` no cuentan para la calificación.
   */
  private async protectMain(plan: StartPlan, fullName: string, branch: string): Promise<void> {
    try {
      const gateway = this.repoGateway({
        installationId: plan.repoInstallationId,
        owner: plan.repoInstallationId === null ? null : plan.repoOwner,
      });
      await gateway.protectBranch(fullName, branch);
    } catch (error) {
      this.logger.warn(
        `Branch protection not applied (${error instanceof GitHubError ? error.reason.slice(0, 40) : 'unknown'})`,
      );
    }
  }

  /**
   * F4.6: repo privado nuevo (en la organización de retos o en la de la empresa) con UN commit raíz:
   * el snapshot del commit fijado + CHALLENGE.md. Ese commit es baseSha (nunca cuenta como
   * entrega). Luego la invitación con push. Idempotente: createRepo reutiliza el repo si existe.
   */
  private async provisionOrgRepo(
    plan: StartPlan,
    orgRepo: OrgRepoStart,
  ): Promise<{
    created: Awaited<ReturnType<GitHubGateway['createRepo']>>;
    baseSha: string;
    startedAt: Date;
    deadlineAt: Date;
  }> {
    const snapshot = await this.snapshots.load(orgRepo.snapshot);
    const gateway = this.repoGateway({
      installationId: plan.repoInstallationId,
      owner: plan.repoInstallationId === null ? null : plan.repoOwner,
    });
    const created = await gateway.createRepo(plan.repoName);
    const startedAt = new Date();
    const deadlineAt = new Date(startedAt.getTime() + plan.minutes * 60_000);
    const markdown = renderChallengeMarkdown({ ...plan.markdown, deadlineAt });
    // Reto propio nivel 2: los tests ocultos de la empresa nunca entran al repo del candidato
    // (buildInitialTree los quita; es el mismo armado que usa el repo de la vacante).
    const files = buildInitialTree({
      base: snapshot,
      config: orgRepo.config,
      challengeMarkdown: markdown,
    });
    const baseSha = await gateway.pushSnapshot(
      created.fullName,
      created.defaultBranch,
      files,
      'chore: challenge base and CHALLENGE.md',
    );
    await gateway.addCollaborator(created.fullName, plan.username, 'push');
    return { created, baseSha, startedAt, deadlineAt };
  }

  /**
   * Plantilla de HireMind con el repo del candidato en la organización de la empresa: la plantilla
   * se baja con la instalación de HireMind y el repo se arma con UN commit raíz (plantilla + app QA
   * + CHALLENGE.md) con el token de la instalación de la empresa. Mismo árbol que el de la vacante.
   */
  private async provisionBuiltinInOrg(plan: StartPlan): Promise<{
    created: Awaited<ReturnType<GitHubGateway['createRepo']>>;
    baseSha: string;
    startedAt: Date;
    deadlineAt: Date;
  }> {
    const base = await this.treeSources.templateFiles(plan.template);
    const overlay =
      plan.appBundleKey === null ? [] : await this.treeSources.appBundle(plan.appBundleKey);
    const gateway = this.repoGateway({
      installationId: plan.repoInstallationId,
      owner: plan.repoOwner,
    });
    const created = await gateway.createRepo(plan.repoName);
    const startedAt = new Date();
    const deadlineAt = new Date(startedAt.getTime() + plan.minutes * 60_000);
    const files = buildInitialTree({
      base,
      overlay,
      challengeMarkdown: renderChallengeMarkdown({ ...plan.markdown, deadlineAt }),
    });
    const baseSha = await gateway.pushSnapshot(
      created.fullName,
      created.defaultBranch,
      files,
      'chore: challenge base and CHALLENGE.md',
    );
    await gateway.addCollaborator(created.fullName, plan.username, 'push');
    return { created, baseSha, startedAt, deadlineAt };
  }

  /** Paquete de la app QA (con todas las fallas) guardado por la generación. */
  private async loadAppBundle(key: string): Promise<GeneratedFile[]> {
    return decodeBundle(Buffer.from(await this.storage.get(key)));
  }

  /** Entrega anticipada: fija el corte ya y cierra (quita escritura y elige el SHA). */
  async submit(claims: CandidateClaims): Promise<CandidateChallenge> {
    const repoId = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) throw invalidSession();
      const repo = await tx.candidateRepo.findUnique({
        where: { interviewId: interview.id },
        select: { id: true, startedAt: true },
      });
      if (repo?.startedAt == null) throw conflict('The challenge has not started');
      await lockCandidateRepo(tx, repo.id);
      const updated = await tx.candidateRepo.updateMany({
        where: { id: repo.id, submittedAt: null, writeRevokedAt: null },
        data: { submittedAt: new Date() },
      });
      if (updated.count === 1) {
        await audit(tx, {
          organizationId: claims.orgId,
          actorId: null,
          action: 'challenge.submit_requested',
          targetType: 'Interview',
          targetId: interview.id,
        });
      }
      return repo.id;
    });
    try {
      await this.close({ organizationId: claims.orgId, candidateRepoId: repoId });
    } catch {
      // GitHub caído: el corte ya quedó fijado; el cierre se reintenta en segundo plano.
      await this.enqueueClose(claims.orgId, repoId).catch(() => undefined);
    }
    return this.view(claims);
  }

  /** Programa (o pide ya) el cierre del reto. Deduplicado por repo y hora. */
  private enqueueClose(
    organizationId: string,
    candidateRepoId: string,
    runAt?: Date,
  ): Promise<void> {
    return this.queue.enqueue(
      CLOSE_CHALLENGE_JOB,
      { organizationId, candidateRepoId } satisfies RepoCloseJob,
      runAt === undefined
        ? {}
        : { runAt, dedupeKey: `close-${candidateRepoId}-${String(runAt.getTime())}` },
    );
  }

  /**
   * Cierre (tarea `close_challenge` al vencer, o entrega anticipada). Idempotente: baja el
   * permiso a lectura y luego registra la entrega con el último SHA a tiempo.
   */
  async close(job: RepoCloseJob): Promise<void> {
    const repo = await this.db.asOrg(job.organizationId, (tx) =>
      tx.candidateRepo.findUnique({ where: { id: job.candidateRepoId }, select: repoSelect }),
    );
    if (repo?.startedAt == null || repo.deadlineAt === null) return;
    const now = new Date();
    // Llegó antes de hora (reloj de la cola) y sin entrega anticipada: se reprograma.
    if (repo.submittedAt === null && repo.deadlineAt.getTime() - now.getTime() > 5_000) {
      await this.enqueueClose(job.organizationId, repo.id, repo.deadlineAt);
      return;
    }
    if (
      repo.writeRevokedAt === null &&
      repo.repoFullName !== null &&
      repo.githubUsername !== null
    ) {
      // F4.6: con el token de la instalación dueña del repo (la de la empresa si vive en su org).
      await this.repoGateway(repo).setCollaboratorPermission(
        repo.repoFullName,
        repo.githubUsername,
        'pull',
      );
    }
    await this.finalize(job, true);
  }

  /** Registra la entrega (una sola vez) y mueve la ronda y la entrevista. */
  private async finalize(job: RepoCloseJob, revoked: boolean): Promise<void> {
    const interviewId = await this.db.asOrg(job.organizationId, async (tx) => {
      const exists = await tx.candidateRepo.findUnique({
        where: { id: job.candidateRepoId },
        select: { id: true, interviewId: true },
      });
      if (exists === null) return null;
      await this.closeRepo(tx, job, revoked);
      return exists.interviewId;
    });
    // F5: con la entrevista en GRADING, la calificación arranca (idempotente).
    if (interviewId !== null) await this.grading.ensureStarted(job.organizationId, interviewId);
  }

  private async closeRepo(tx: Tx, job: RepoCloseJob, revoked: boolean): Promise<void> {
    {
      await lockCandidateRepo(tx, job.candidateRepoId);
      const repo = await tx.candidateRepo.findUniqueOrThrow({
        where: { id: job.candidateRepoId },
        select: repoSelect,
      });
      if (repo.startedAt === null) return;
      const now = new Date();
      const round = await tx.round.findUniqueOrThrow({
        where: { id: repo.roundId },
        select: { status: true },
      });
      const alreadyClosed = round.status !== 'PENDING' && round.status !== 'IN_PROGRESS';
      if (alreadyClosed && (repo.writeRevokedAt !== null || !revoked)) return;

      const submittedSha = await latestOnTimeSha(tx, repo);
      await tx.candidateRepo.update({
        where: { id: repo.id },
        data: {
          ...(revoked && repo.writeRevokedAt === null ? { writeRevokedAt: now } : {}),
          submittedAt: repo.submittedAt ?? now,
          submittedSha,
        },
      });
      if (alreadyClosed) return;
      await tx.round.update({
        where: { id: repo.roundId },
        data: { status: 'COMPLETED', endedAt: now },
      });
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: repo.interviewId },
        select: { status: true },
      });
      if (interview.status === 'CHALLENGE') {
        assertTransition('CHALLENGE', 'GRADING');
        await tx.interview.updateMany({
          where: { id: repo.interviewId, status: 'CHALLENGE' },
          data: { status: 'GRADING' },
        });
      }
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'challenge.submitted',
        targetType: 'Interview',
        targetId: repo.interviewId,
        before: { status: interview.status },
        after: {
          status: interview.status === 'CHALLENGE' ? 'GRADING' : interview.status,
          submittedSha,
          writeRevoked: revoked,
          cutoff:
            pushCutoff({ ...repo, submittedAt: repo.submittedAt ?? now })?.toISOString() ?? null,
        },
      });
      await notifyInterview(tx, {
        organizationId: job.organizationId,
        interviewId: repo.interviewId,
        type: 'CHALLENGE_SUBMITTED',
      });
    }
  }

  /** Reto de la vacante y que el candidato no haya iniciado. Devuelve el id del reto. */
  private async assertNotStarted(tx: Tx, interviewId: string): Promise<string> {
    const row = await tx.interview.findUniqueOrThrow({
      where: { id: interviewId },
      select: {
        job: {
          select: { evaluationMode: true, challenge: { select: { id: true, type: true } } },
        },
      },
    });
    // Modo TECHNICAL_INTERVIEW: sin ronda de reto ni repo aunque quede un reto de antes del cambio.
    if (row.job.evaluationMode !== 'CHALLENGE') throw conflict('This job has no challenge');
    if (row.job.challenge?.type !== 'CODE') throw notFound('No challenge for this interview yet');
    const repo = await tx.candidateRepo.findUnique({
      where: { interviewId },
      select: { startedAt: true, repoFullName: true },
    });
    if (repo?.startedAt != null || repo?.repoFullName != null) {
      throw conflict('The challenge has already started');
    }
    return row.job.challenge.id;
  }
}
