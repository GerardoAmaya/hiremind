import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import type { RepoValidationResult } from '@hiremind/shared';
import { DbService, type DbContextHandle, type Tx } from '../db/db.service.js';
import { deliveryRef, pushCutoff } from './candidate-challenge-state.js';
import { latestOnTimeSha, lockCandidateRepo } from './candidate-challenge.service.js';

/** Eventos que el contrato acepta; cualquier otro se ignora con 204. */
export const GITHUB_EVENTS = new Set([
  'push',
  'ping',
  'installation',
  'installation_repositories',
  'member',
]);
const EVENT_HEADER = /^[a-z_]{1,50}$/;
/** X-GitHub-Delivery es un GUID. */
const DELIVERY_HEADER =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SIGNATURE_HEADER = /^sha256=([0-9a-f]{64})$/;

/**
 * Verifica X-Hub-Signature-256 (HMAC-SHA256 del cuerpo crudo con el secreto del webhook) en tiempo
 * constante. Sin secreto configurado, nada es válido.
 */
export function verifyGitHubSignature(
  secret: string | undefined,
  rawBody: Buffer,
  header: string | undefined,
): boolean {
  if (secret === undefined || secret.length === 0) return false;
  if (header === undefined || header.length > 100) return false;
  const match = SIGNATURE_HEADER.exec(header);
  if (match?.[1] === undefined) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const received = Buffer.from(match[1], 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function parseEventHeader(value: string | undefined): string | null {
  return value !== undefined && EVENT_HEADER.test(value) ? value : null;
}

export function parseDeliveryHeader(value: string | undefined): string | null {
  return value !== undefined && DELIVERY_HEADER.test(value) ? value.toLowerCase() : null;
}

/** Lista blanca del payload de push: solo lo que se usa (el resto se descarta). */
export const pushPayloadSchema = z.object({
  ref: z.string().min(1).max(255),
  after: z.string().regex(/^[0-9a-f]{40}$/),
  deleted: z.boolean().optional(),
  repository: z.object({
    // F4.6: el id del repo se compara con el guardado (un repo borrado y recreado con el mismo
    // nombre no cuenta).
    id: z.number().int().positive().optional(),
    full_name: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
  }),
  installation: z.object({ id: z.number().int().positive() }).optional(),
  commits: z.array(z.unknown()).max(5000).optional(),
});

const installationRef = z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) });

/** F4.6: ciclo de vida de la instalación (lista blanca: solo la acción y el id). */
export const installationPayloadSchema = z.object({
  action: z.string().min(1).max(50),
  installation: installationRef,
});

/** F4.6: repos quitados de la instalación (solo los ids). */
export const installationRepositoriesPayloadSchema = z.object({
  action: z.string().min(1).max(50),
  installation: installationRef,
  repositories_removed: z
    .array(z.object({ id: z.number().int().positive() }))
    .max(5000)
    .optional(),
});

type ConnectionStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';

/** Acción de `installation` -> estado de la conexión (y desde qué estados aplica). */
const INSTALLATION_TRANSITIONS: Partial<
  Record<string, { to: ConnectionStatus; from: readonly ConnectionStatus[] }>
> = {
  deleted: { to: 'REVOKED', from: ['ACTIVE', 'SUSPENDED'] },
  suspend: { to: 'SUSPENDED', from: ['ACTIVE'] },
  unsuspend: { to: 'ACTIVE', from: ['SUSPENDED'] },
};

export type WebhookOutcome = 'ignored' | 'duplicate' | 'recorded';

/**
 * Webhook de la GitHub App (F4). La hora válida de un push es la de RECEPCIÓN (`receivedAt`, del
 * servidor), nunca la fecha del commit. Deduplicación, búsqueda del repo y registro del push van
 * en una sola transacción: una entrega se procesa entera o se puede reintentar.
 */
@Injectable()
export class GitHubWebhookService {
  constructor(private readonly db: DbService) {}

  async handle(
    event: string,
    deliveryId: string,
    body: unknown,
    receivedAt: Date,
  ): Promise<WebhookOutcome> {
    if (!GITHUB_EVENTS.has(event)) return 'ignored';
    const push = event === 'push' ? pushPayloadSchema.safeParse(body) : null;
    return this.db.authFlow(async (tx, ctx) => {
      const inserted = await tx.webhookDelivery.createMany({
        data: [{ deliveryId, event }],
        skipDuplicates: true,
      });
      if (inserted.count === 0) return 'duplicate';
      if (event === 'installation' || event === 'installation_repositories') {
        return this.handleInstallation(tx, ctx, event, body);
      }
      if (push === null || !push.success || push.data.deleted === true) return 'ignored';

      const fullName = push.data.repository.full_name.toLowerCase();
      // RLS: sin empresa en contexto, solo el repo con ese nombre exacto.
      await ctx.set({ lookupRepo: fullName });
      const found = await tx.candidateRepo.findUnique({
        where: { repoFullName: fullName },
        select: { id: true, organizationId: true, repoId: true, installationId: true },
      });
      if (found === null) return 'ignored';
      // F4.6: el repo y la instalación del evento deben ser los guardados al crear el repo (los
      // de una empresa viven en SU organización y llegan con SU instalación).
      if (found.repoId !== null && push.data.repository.id !== Number(found.repoId)) {
        return 'ignored';
      }
      if (
        found.installationId !== null &&
        push.data.installation?.id !== Number(found.installationId)
      ) {
        return 'ignored';
      }
      await ctx.set({ lookupRepo: undefined, orgId: found.organizationId });

      await lockCandidateRepo(tx, found.id);
      const repo = await tx.candidateRepo.findUniqueOrThrow({
        where: { id: found.id },
        select: {
          id: true,
          interviewId: true,
          defaultBranch: true,
          deliveryBranch: true,
          baseSha: true,
          startedAt: true,
          deadlineAt: true,
          submittedAt: true,
          writeRevokedAt: true,
          submittedSha: true,
        },
      });
      // Solo la rama de entrega de un reto ya iniciado (repos nuevos: `solution`; repos anteriores:
      // la rama por defecto). Un push solo a `main` nunca cuenta como entrega.
      if (repo.startedAt === null || push.data.ref !== deliveryRef(repo)) {
        return 'ignored';
      }
      const cutoff = pushCutoff(repo);
      const late = cutoff !== null && receivedAt.getTime() > cutoff.getTime();
      await tx.pushEvent.create({
        data: {
          organizationId: found.organizationId,
          candidateRepoId: repo.id,
          deliveryId,
          sha: push.data.after,
          ref: push.data.ref,
          receivedAt,
          late,
          commitCount: push.data.commits?.length ?? 0,
        },
      });
      // Push a tiempo cuyo webhook se procesó después del cierre: la entrega se recalcula.
      if (!late && repo.writeRevokedAt !== null) {
        const sha = await latestOnTimeSha(tx, repo);
        if (sha !== repo.submittedSha) {
          await tx.candidateRepo.update({ where: { id: repo.id }, data: { submittedSha: sha } });
        }
      }
      if (late) {
        await audit(tx, {
          organizationId: found.organizationId,
          actorId: null,
          action: 'challenge.late_push',
          targetType: 'Interview',
          targetId: repo.interviewId,
          after: { sha: push.data.after, receivedAt: receivedAt.toISOString() },
        });
      }
      return 'recorded';
    });
  }

  /**
   * F4.6: la empresa desinstaló, suspendió o reactivó la App, o quitó repos de la instalación.
   * La conexión se busca por el id exacto de la instalación (RLS) y se actualiza con su empresa.
   * Desinstalada = REVOKED: no se genera ni se inicia nada más sobre ese repo.
   */
  private async handleInstallation(
    tx: Tx,
    ctx: DbContextHandle,
    event: 'installation' | 'installation_repositories',
    body: unknown,
  ): Promise<WebhookOutcome> {
    const parsed =
      event === 'installation'
        ? installationPayloadSchema.safeParse(body)
        : installationRepositoriesPayloadSchema.safeParse(body);
    if (!parsed.success) return 'ignored';
    const installationId = parsed.data.installation.id;
    await ctx.set({ lookupInstallation: String(installationId) });
    const connection = await tx.githubConnection.findUnique({
      where: { installationId: BigInt(installationId) },
      select: { id: true, organizationId: true, status: true, repoId: true },
    });
    if (connection === null) return 'ignored';
    await ctx.set({ lookupInstallation: undefined, orgId: connection.organizationId });

    if (event === 'installation') {
      const transition = INSTALLATION_TRANSITIONS[parsed.data.action];
      if (transition === undefined || !transition.from.includes(connection.status)) {
        return 'ignored';
      }
      await tx.githubConnection.update({
        where: { id: connection.id },
        data: { status: transition.to },
      });
      await audit(tx, {
        organizationId: connection.organizationId,
        actorId: null,
        action: `github.installation_${parsed.data.action}`,
        targetType: 'GithubConnection',
        targetId: connection.id,
        before: { status: connection.status },
        after: { status: transition.to },
      });
      return 'recorded';
    }

    const removed = installationRepositoriesPayloadSchema.safeParse(body);
    const removedIds = removed.success ? (removed.data.repositories_removed ?? []) : [];
    if (
      parsed.data.action !== 'removed' ||
      connection.repoId === null ||
      !removedIds.some((r) => r.id === Number(connection.repoId))
    ) {
      return 'ignored';
    }
    // El repo elegido ya no es accesible: queda marcado y la próxima generación lo revalida (409).
    const validation: RepoValidationResult = {
      ok: false,
      commitSha: null,
      issues: [{ code: 'not_accessible' }],
      checkedAt: new Date().toISOString(),
    };
    await tx.githubConnection.update({
      where: { id: connection.id },
      data: { lastValidatedSha: null, lastValidation: validation },
    });
    await audit(tx, {
      organizationId: connection.organizationId,
      actorId: null,
      action: 'github.repo_removed',
      targetType: 'GithubConnection',
      targetId: connection.id,
      after: { repoId: Number(connection.repoId) },
    });
    return 'recorded';
  }
}
