import { likeLiteral } from '../common/like.js';
import { Inject, Injectable } from '@nestjs/common';
import type { AiService } from '@hiremind/ai';
import { AiError } from '@hiremind/ai';
import {
  DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
  effectiveTechnicalQuestionCount,
  isTechnicalQuestionCountValid,
  isTemplateAllowed,
  jobDraftSchema,
  POSTING_LIST_MAX_ITEMS,
  postingItemSchema,
  roundWeightsSchema,
  technicalInterviewQuestionSchema,
  technicalInterviewWeightsSchema,
  TECHNICAL_QUESTIONS_COUNT_ERROR,
  type EvaluationMode,
  type InterviewStatus,
  type TechnicalInterviewQuestion,
  SUPPORTED_JOB_CATEGORIES,
  TEMPLATES_BY_CATEGORY,
  type ChallengeTemplateKey,
  type Job,
  type JobCategory,
  type JobDraft,
  type JobDraftRequest,
  type JobInput,
  type JobListQuery,
  type JobPatch,
  type JobSummary,
  type Page,
} from '@hiremind/shared';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { audit } from '../audit/audit.js';
import { cancelPendingGeneration } from '../challenge/challenge-gen.processor.js';
import type { AuthContext } from '../auth/guards.js';
import { ApiError, badRequest, conflict, notFound } from '../common/api-error.js';
import { keysetAfter, keysetOrder, keysetTake, toPage } from '../common/pagination.js';
import { DbService, type Tx } from '../db/db.service.js';
import type { Job as JobRow, Prisma } from '../generated/prisma/client.js';
import { z } from 'zod';
import { postingData, postingOf, salaryOf, splitPosting } from './job-posting.js';

const jobNotFound = () => notFound('Job not found');

/**
 * Categoría y plantilla de la vacante YA combinada (alta o PATCH): 422 si la categoría aún no se
 * puede publicar o la plantilla no corresponde a la categoría (roles.ts).
 */
export function assertCategoryTemplate(
  category: JobCategory,
  template: ChallengeTemplateKey,
): void {
  if (!SUPPORTED_JOB_CATEGORIES.includes(category)) {
    throw new ApiError(422, 'validation_failed', 'This job category is not available yet');
  }
  if (!isTemplateAllowed(category, template)) {
    throw new ApiError(
      422,
      'validation_failed',
      'The challenge template does not match the category',
    );
  }
}

/** Sugerencia de la IA: sin categoría válida para la plantilla, se ajusta o se descarta. */
function sanitizeDraft(raw: JobDraft): JobDraft {
  // Listas de publicación: solo puntos válidos (largo, sin caracteres de control), sin repetir y
  // hasta el máximo. Así el formulario nunca recibe algo que luego rechace al guardar.
  const draft: JobDraft = {
    ...raw,
    responsibilities: cleanPostingList(raw.responsibilities),
    requirements: cleanPostingList(raw.requirements),
    benefits: cleanPostingList(raw.benefits),
    workplaceType: raw.workplaceType ?? null,
    employmentType: raw.employmentType ?? null,
  };
  const { category, ...rest } = draft;
  if (category === undefined) return rest;
  if (isTemplateAllowed(category, draft.template)) return draft;
  const fallback = TEMPLATES_BY_CATEGORY[category][0];
  return { ...rest, category, template: fallback };
}

function cleanPostingList(items: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items ?? []) {
    // El modelo a veces antepone viñetas o numeración: se quitan.
    const parsed = postingItemSchema.safeParse(item.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ''));
    if (!parsed.success) continue;
    const key = parsed.data.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed.data);
    if (out.length >= POSTING_LIST_MAX_ITEMS) break;
  }
  return out;
}

/** Quita las llaves con undefined (exactOptionalPropertyTypes): un PATCH solo toca lo enviado. */
function definedOnly<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

/**
 * Estados en los que el candidato ya empezó su entrevista: desde ahí el modo de evaluación y las
 * preguntas de la vacante quedan bloqueados (mismas preguntas para todos = comparabilidad).
 */
export const EVALUATION_LOCK_STATUSES: readonly InterviewStatus[] = [
  'BEHAVIORAL',
  'CHALLENGE',
  'GRADING',
  'DEFENSE',
  'TECHNICAL',
  'EVALUATING',
  'COMPLETED',
];

/** Incluye el conteo de entrevistas que ya empezaron (para `evaluationLocked`). */
export const withLockCount = {
  _count: {
    select: { interviews: { where: { status: { in: [...EVALUATION_LOCK_STATUSES] } } } },
  },
} satisfies Prisma.JobInclude;
export type JobWithLock = JobRow & { _count: { interviews: number } };

const storedQuestionsSchema = z.array(technicalInterviewQuestionSchema);

/** Preguntas guardadas en la vacante (validadas; vacío si el JSON no cuadra). */
export function storedTechnicalQuestions(value: unknown): TechnicalInterviewQuestion[] {
  const parsed = storedQuestionsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** El modo TECHNICAL_INTERVIEW necesita 5 a 8 preguntas (validación sobre la vacante combinada). */
function assertTechnicalQuestions(mode: EvaluationMode, questions: readonly unknown[]): void {
  if (mode === 'TECHNICAL_INTERVIEW' && !isTechnicalQuestionCountValid(questions.length)) {
    throw new ApiError(422, 'validation_failed', TECHNICAL_QUESTIONS_COUNT_ERROR);
  }
}

/**
 * Regla de consistencia de las preguntas técnicas cortas de la ronda conductual (la más simple y
 * segura): con TECHNICAL_INTERVIEW ambas quedan en vacío/0; con N > 0 preguntas escritas la
 * cantidad es N (se ignora lo que mande el cliente, p. ej. una web anterior que solo conoce el
 * número); sin preguntas escritas manda `technicalQuestions` y el entrevistador las inventa.
 */
function behavioralShort(
  mode: EvaluationMode,
  written: readonly string[],
  count: number,
): { behavioralTechnicalQuestions: string[]; technicalQuestions: number } {
  if (mode === 'TECHNICAL_INTERVIEW')
    return { behavioralTechnicalQuestions: [], technicalQuestions: 0 };
  return {
    behavioralTechnicalQuestions: [...written],
    technicalQuestions: effectiveTechnicalQuestionCount(written, count),
  };
}

/** Mismo contenido de preguntas (texto, nota y orden). */
function sameQuestions(
  a: readonly TechnicalInterviewQuestion[],
  b: readonly TechnicalInterviewQuestion[],
): boolean {
  const key = (list: readonly TechnicalInterviewQuestion[]) =>
    JSON.stringify(list.map((q) => [q.text, q.expectedPoints]));
  return key(a) === key(b);
}

export function toJob(row: JobWithLock): Job {
  // Los pesos se validan al guardar; si una fila vieja no cumpliera, se usan los por defecto.
  const weights = roundWeightsSchema.safeParse(row.weights);
  const technicalWeights = technicalInterviewWeightsSchema.safeParse(row.technicalInterviewWeights);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    level: row.level,
    stack: row.stack,
    language: row.language,
    category: row.category,
    template: row.template,
    challengeMinutes: row.challengeMinutes,
    aiAllowed: row.aiAllowed,
    weights: weights.success
      ? weights.data
      : { behavioral: 20, tests: 30, review: 25, defense: 25 },
    behavioralPersonaId: row.behavioralPersonaId,
    defensePersonaId: row.defensePersonaId,
    status: row.status,
    technicalQuestions: row.technicalQuestions,
    behavioralTechnicalQuestions: row.behavioralTechnicalQuestions,
    evaluationMode: row.evaluationMode,
    technicalInterviewQuestions: storedTechnicalQuestions(row.technicalInterviewQuestions),
    technicalInterviewWeights: technicalWeights.success
      ? technicalWeights.data
      : DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
    evaluationLocked: row._count.interviews > 0,
    published: row.published,
    ...postingOf(row),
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

  /** Página de vacantes (las más nuevas primero), opcionalmente solo de un estado. */
  async list(query: JobListQuery): Promise<Page<Job>> {
    const rows = await this.db.tenant((tx) =>
      tx.job.findMany({
        where: {
          AND: [
            query.status === undefined ? {} : { status: query.status },
            query.q === undefined
              ? {}
              : { title: { contains: likeLiteral(query.q), mode: 'insensitive' } },
            keysetAfter(query.cursor, 'createdAt'),
          ],
        },
        orderBy: keysetOrder('createdAt'),
        take: keysetTake(query),
        include: withLockCount,
      }),
    );
    return toPage(rows, query, (r) => r.createdAt, toJob);
  }

  /** Conteos del panel: todas las vacantes y las abiertas. */
  async summary(): Promise<JobSummary> {
    return this.db.tenant(async (tx) => {
      const total = await tx.job.count();
      const open = await tx.job.count({ where: { status: 'OPEN' } });
      return { total, open };
    });
  }

  async get(jobId: string): Promise<Job> {
    const row = await this.db.tenant((tx) =>
      tx.job.findUnique({ where: { id: jobId }, include: withLockCount }),
    );
    if (row === null) throw jobNotFound();
    return toJob(row);
  }

  async create(auth: AuthContext, input: JobInput): Promise<Job> {
    // El esquema ya lo refina; se repite aquí para que el servicio no dependa del pipe.
    assertCategoryTemplate(input.category, input.template);
    assertTechnicalQuestions(input.evaluationMode, input.technicalInterviewQuestions);
    return this.db.tenant(async (tx) => {
      await assertPersonas(tx, input.behavioralPersonaId, input.defensePersonaId);
      // Publicación: location y salary son objetos en el contrato y columnas planas en la tabla.
      const { posting, rest } = splitPosting(input);
      const row = await tx.job.create({
        data: {
          ...rest,
          ...postingData(posting),
          // Con la entrevista técnica, las preguntas cortas de la ronda conductual sobran (cantidad
          // 0 y lista vacía). Si no, la lista escrita manda sobre la cantidad (ver behavioralShort).
          ...behavioralShort(
            input.evaluationMode,
            input.behavioralTechnicalQuestions,
            input.technicalQuestions,
          ),
          organizationId: auth.orgId,
          createdById: auth.userId,
        },
        include: withLockCount,
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'job.created',
        targetType: 'Job',
        targetId: row.id,
        after: {
          status: row.status,
          category: row.category,
          template: row.template,
          level: row.level,
          evaluationMode: row.evaluationMode,
          technicalInterviewQuestions: input.technicalInterviewQuestions.length,
        },
      });
      return toJob(row);
    });
  }

  async update(auth: AuthContext, jobId: string, patch: JobPatch): Promise<Job> {
    return this.db.tenant(async (tx) => {
      const current = await tx.job.findUnique({ where: { id: jobId }, include: withLockCount });
      if (current === null) throw jobNotFound();
      // Validación sobre la vacante combinada: un PATCH de solo la plantilla no puede romper la
      // combinación con la categoría guardada (ni al revés).
      const category = patch.category ?? current.category;
      const template = patch.template ?? current.template;
      if (patch.category !== undefined || patch.template !== undefined) {
        assertCategoryTemplate(category, template);
        if (template !== current.template) {
          const challenge = await tx.challenge.findUnique({
            where: { jobId },
            select: { status: true },
          });
          // Un reto publicado ya lo pueden estar resolviendo candidatos: no cambia de plantilla.
          if (challenge?.status === 'PUBLISHED') {
            throw conflict('The challenge is already published; its template cannot change');
          }
        }
      }
      if (patch.behavioralPersonaId !== undefined || patch.defensePersonaId !== undefined) {
        await assertPersonas(
          tx,
          patch.behavioralPersonaId ?? current.behavioralPersonaId,
          patch.defensePersonaId ?? current.defensePersonaId,
        );
      }
      // Modo de evaluación sobre la vacante combinada (igual que categoría/plantilla).
      const currentQuestions = storedTechnicalQuestions(current.technicalInterviewQuestions);
      const mode = patch.evaluationMode ?? current.evaluationMode;
      const questions: TechnicalInterviewQuestion[] =
        patch.technicalInterviewQuestions ?? currentQuestions;
      assertTechnicalQuestions(mode, questions);
      const evaluationChanged =
        mode !== current.evaluationMode ||
        !sameQuestions(questions, currentQuestions) ||
        (patch.behavioralTechnicalQuestions !== undefined &&
          JSON.stringify(patch.behavioralTechnicalQuestions) !==
            JSON.stringify(current.behavioralTechnicalQuestions));
      // Un candidato ya empezó: cambiar el modo o las preguntas rompería la comparabilidad.
      if (evaluationChanged && current._count.interviews > 0) {
        throw conflict('A candidate already started; the evaluation mode and questions are locked');
      }
      const { posting, rest } = splitPosting(patch);
      const data: Prisma.JobUncheckedUpdateInput = {
        ...definedOnly(rest),
        ...postingData(definedOnly(posting), salaryOf(current)),
      };
      // Preguntas cortas de la ronda conductual: la lista escrita manda sobre la cantidad.
      const written = patch.behavioralTechnicalQuestions ?? current.behavioralTechnicalQuestions;
      Object.assign(
        data,
        behavioralShort(mode, written, patch.technicalQuestions ?? current.technicalQuestions),
      );
      // Fecha de publicación (careers): cerrar o volver a borrador termina la publicación; si una
      // vacante publicada se reabre, vuelve a ser pública hoy. Editar otros campos no la toca.
      const status = patch.status ?? current.status;
      if (status !== current.status) {
        if (status !== 'OPEN') data.publishedAt = null;
        else if (current.published) data.publishedAt = new Date();
      }
      const row = await tx.job.update({ where: { id: jobId }, data, include: withLockCount });
      // CHALLENGE -> TECHNICAL_INTERVIEW: una generación pendiente se corta (sin IA). Lo ya
      // generado se conserva (no se borra) y vuelve a servir si la vacante regresa a CHALLENGE.
      if (mode === 'TECHNICAL_INTERVIEW' && current.evaluationMode !== 'TECHNICAL_INTERVIEW') {
        const challenge = await tx.challenge.findUnique({
          where: { jobId },
          select: { id: true, status: true },
        });
        if (challenge?.status === 'GENERATING') {
          await cancelPendingGeneration(tx, {
            organizationId: auth.orgId,
            challengeId: challenge.id,
            actorId: auth.userId,
          });
        }
      }
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'job.updated',
        targetType: 'Job',
        targetId: row.id,
        before: { status: current.status, evaluationMode: current.evaluationMode },
        after: {
          status: row.status,
          evaluationMode: row.evaluationMode,
          fields: Object.keys(patch),
        },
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
    return sanitizeDraft(parsed.data);
  }
}
