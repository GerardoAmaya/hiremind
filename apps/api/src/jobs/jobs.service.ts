import { Inject, Injectable } from '@nestjs/common';
import type { AiService } from '@hiremind/ai';
import { AiError } from '@hiremind/ai';
import {
  jobDraftSchema,
  roundWeightsSchema,
  type Job,
  type JobDraft,
  type JobDraftRequest,
  type JobInput,
  type JobPatch,
} from '@hiremind/shared';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import { badRequest, notFound } from '../common/api-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import type { Job as JobRow, Prisma } from '../generated/prisma/client.js';

const jobNotFound = () => notFound('Job not found');

/** Quita las llaves con undefined (exactOptionalPropertyTypes): un PATCH solo toca lo enviado. */
function definedOnly<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

export function toJob(row: JobRow): Job {
  // Los pesos se validan al guardar; si una fila vieja no cumpliera, se usan los por defecto.
  const weights = roundWeightsSchema.safeParse(row.weights);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    level: row.level,
    stack: row.stack,
    language: row.language,
    template: row.template,
    challengeMinutes: row.challengeMinutes,
    aiAllowed: row.aiAllowed,
    weights: weights.success
      ? weights.data
      : { behavioral: 20, tests: 30, review: 25, defense: 25 },
    behavioralPersonaId: row.behavioralPersonaId,
    defensePersonaId: row.defensePersonaId,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Las personas deben ser visibles para la empresa (globales o propias) y tener el rol correcto.
 * Una persona de otra empresa no aparece (extensión + RLS) y se rechaza igual que una inexistente.
 */
async function assertPersonas(tx: Tx, behavioralId: string, defenseId: string): Promise<void> {
  const personas = await tx.persona.findMany({
    where: { id: { in: [behavioralId, defenseId] } },
    select: { id: true, role: true },
  });
  const behavioral = personas.find((p) => p.id === behavioralId);
  const defense = personas.find((p) => p.id === defenseId);
  if (behavioral?.role !== 'BEHAVIORAL' || defense?.role !== 'DEFENSE') {
    throw badRequest('Invalid persona for this role');
  }
}

@Injectable()
export class JobsService {
  constructor(
    private readonly db: DbService,
    private readonly quota: AiQuotaService,
    @Inject(AI_SERVICE) private readonly ai: AiService,
    @Inject(AI_REQUESTS) private readonly requests: AiRequestBuilders,
  ) {}

  async list(): Promise<{ items: Job[] }> {
    const rows = await this.db.tenant((tx) =>
      tx.job.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
    );
    return { items: rows.map(toJob) };
  }

  async get(jobId: string): Promise<Job> {
    const row = await this.db.tenant((tx) => tx.job.findUnique({ where: { id: jobId } }));
    if (row === null) throw jobNotFound();
    return toJob(row);
  }

  async create(auth: AuthContext, input: JobInput): Promise<Job> {
    return this.db.tenant(async (tx) => {
      await assertPersonas(tx, input.behavioralPersonaId, input.defensePersonaId);
      const row = await tx.job.create({
        data: { ...input, organizationId: auth.orgId, createdById: auth.userId },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'job.created',
        targetType: 'Job',
        targetId: row.id,
        after: { status: row.status, template: row.template, level: row.level },
      });
      return toJob(row);
    });
  }

  async update(auth: AuthContext, jobId: string, patch: JobPatch): Promise<Job> {
    return this.db.tenant(async (tx) => {
      const current = await tx.job.findUnique({ where: { id: jobId } });
      if (current === null) throw jobNotFound();
      if (patch.behavioralPersonaId !== undefined || patch.defensePersonaId !== undefined) {
        await assertPersonas(
          tx,
          patch.behavioralPersonaId ?? current.behavioralPersonaId,
          patch.defensePersonaId ?? current.defensePersonaId,
        );
      }
      const data: Prisma.JobUncheckedUpdateInput = definedOnly(patch);
      const row = await tx.job.update({ where: { id: jobId }, data });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'job.updated',
        targetType: 'Job',
        targetId: row.id,
        before: { status: current.status },
        after: { status: row.status, fields: Object.keys(patch) },
      });
      return toJob(row);
    });
  }

  /** Asistente de vacante con IA: cuota diaria por empresa, petición de packages/ai y salida validada. */
  async draft(auth: AuthContext, input: JobDraftRequest): Promise<JobDraft> {
    await this.quota.assertAvailable(auth.orgId);
    const draft = await this.ai.run(this.requests.jobDraft(input), {
      organizationId: auth.orgId,
    });
    const parsed = jobDraftSchema.safeParse(draft);
    if (!parsed.success) throw new AiError('invalid_output', 'Job draft failed validation');
    return parsed.data;
  }
}
