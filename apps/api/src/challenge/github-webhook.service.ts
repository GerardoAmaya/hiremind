import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import { DbService } from '../db/db.service.js';
import { pushCutoff } from './candidate-challenge-state.js';
import { latestOnTimeSha, lockCandidateRepo } from './candidate-challenge.service.js';

/** Eventos que el contrato acepta; cualquier otro se ignora con 204. */
export const GITHUB_EVENTS = new Set(['push', 'ping', 'installation', 'member']);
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
    full_name: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
  }),
  commits: z.array(z.unknown()).max(5000).optional(),
});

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
      if (push === null || !push.success || push.data.deleted === true) return 'ignored';

      const fullName = push.data.repository.full_name.toLowerCase();
      // RLS: sin empresa en contexto, solo el repo con ese nombre exacto.
      await ctx.set({ lookupRepo: fullName });
      const found = await tx.candidateRepo.findUnique({
        where: { repoFullName: fullName },
        select: { id: true, organizationId: true },
      });
      if (found === null) return 'ignored';
      await ctx.set({ lookupRepo: undefined, orgId: found.organizationId });

      await lockCandidateRepo(tx, found.id);
      const repo = await tx.candidateRepo.findUniqueOrThrow({
        where: { id: found.id },
        select: {
          id: true,
          interviewId: true,
          defaultBranch: true,
          baseSha: true,
          startedAt: true,
          deadlineAt: true,
          submittedAt: true,
          writeRevokedAt: true,
          submittedSha: true,
        },
      });
      // Solo la rama por defecto de un reto ya iniciado (el commit de CHALLENGE.md llega antes).
      if (
        repo.startedAt === null ||
        push.data.ref !== `refs/heads/${repo.defaultBranch ?? 'main'}`
      ) {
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
}
