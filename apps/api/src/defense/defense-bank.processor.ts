import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AiError, type DefenseBankInput } from '@hiremind/ai';
import {
  casePartSchema,
  DEFENSE_QUESTIONS,
  defenseBankOutputSchema,
  defenseModeForTemplate,
  defensePersonaKindFor,
  defensePersonaKindSchema,
  defenseModeSchema,
  defenseSnapshotSchema,
  generateDefenseBankJobSchema,
  gradeDiffSchema,
  gradePartSummarySchema,
  reviewPartSchema,
  rubricPartSchema,
  testsPartSchema,
  type ChallengeTemplateKey,
  type DefenseSnapshot,
  type GenerateDefenseBankJob,
  type RubricPart,
} from '@hiremind/shared';
import { z } from 'zod';
import { audit } from '../audit/audit.js';
import { notifyInterview } from '../notifications/notify.js';
import { isRetryableAiFailure } from '../candidates/cv-profile.processor.js';
import {
  assertRepoPath,
  gatewayForRepo,
  GitHubError,
  GitHubGateway,
} from '../challenge/github/github.gateway.js';
import { DbService } from '../db/db.service.js';
import { JobQueue } from '../queue/job-queue.js';
import { StorageService } from '../storage/storage.service.js';
import {
  capFile,
  capTotal,
  pathsToFetch,
  selectedQuestions,
  verifyBank,
  type SnapshotFile,
} from './anchors.js';
import { DefenseAi } from './defense-ai.js';
import { submissionSections } from './defense-sections.js';

export const DEFENSE_BANK_JOB = 'defense_bank';
/** Ruta de Cloud Tasks: POST /internal/v1/jobs/generate-defense-bank. */
export const DEFENSE_BANK_ROUTE = 'generate-defense-bank';
/** Intentos de la tarea (IA o GitHub caídos); cuota, tope o salida inválida no se reintentan. */
export const DEFENSE_BANK_ATTEMPTS = 4;
/** Líneas máximas del resumen de la calificación que ve la IA. */
const GRADE_FINDINGS_MAX = 40;

/** Llave en R2 del snapshot de código de un intento del banco (la genera el servidor). */
export function defenseSnapshotKey(ids: {
  organizationId: string;
  interviewId: string;
  bankId: string;
  attempt: number;
}): string {
  return `orgs/${ids.organizationId}/interviews/${ids.interviewId}/defense/${ids.bankId}/snapshot-${String(ids.attempt)}.json`;
}

/** Correlación de las AiCall de un intento del banco. */
export const bankCorrelationId = (bankId: string, attempt: number) =>
  `defense-bank:${bankId}:${String(attempt)}`;

/** Fallo que se reintenta: IA caída o lenta, GitHub con 5xx o red, almacenamiento. */
export function isRetryableBankFailure(error: unknown): boolean {
  if (error instanceof GitHubError) return error.retryable;
  return isRetryableAiFailure(error);
}

/** Resumen corto de la calificación (F5) para la IA: puntajes y lo que falló. Sin PII. */
export function gradeFindings(grade: {
  score: number | null;
  parts: unknown;
  tests: unknown;
  review: unknown;
  rubric: unknown;
  casePart: unknown;
}): string[] {
  const lines: string[] = [
    `Overall challenge score: ${grade.score === null ? 'n/a' : String(grade.score)}/100`,
  ];
  const parts = z.array(gradePartSummarySchema).safeParse(grade.parts);
  for (const p of parts.success ? parts.data : []) {
    lines.push(
      `Part ${p.key}: ${p.score === null ? 'n/a' : String(Math.round(p.score))}/100 (${p.status})`,
    );
  }
  const tests = testsPartSchema.safeParse(grade.tests);
  if (tests.success) {
    for (const story of tests.data.stories) {
      if (story.status === 'complete') continue;
      lines.push(
        `Story "${story.title}": ${String(story.passed)}/${String(story.total)} hidden tests passed`,
      );
    }
  }
  const review = reviewPartSchema.safeParse(grade.review);
  if (review.success && review.data.summary !== null) lines.push(`Review: ${review.data.summary}`);
  const rubricLines = (rubric: RubricPart) => {
    for (const c of rubric.criteria) {
      lines.push(`Criterion "${c.title}": level ${c.level === null ? 'n/a' : String(c.level)}`);
    }
    for (const i of rubric.insights) {
      if (!i.covered) lines.push(`Missed insight: ${i.insight}`);
    }
  };
  const rubric = rubricPartSchema.safeParse(grade.rubric);
  if (rubric.success) rubricLines(rubric.data);
  const casePart = casePartSchema.safeParse(grade.casePart);
  if (casePart.success) {
    if (casePart.data.key !== null)
      lines.push(`Answer key score: ${JSON.stringify(casePart.data.key).slice(0, 300)}`);
    if (casePart.data.writing !== null) rubricLines(casePart.data.writing);
  }
  return lines.slice(0, GRADE_FINDINGS_MAX).map((l) => l.slice(0, 400));
}

interface BankContext {
  bank: { id: string; interviewId: string; attempt: number };
  repoFullName: string | null;
  /** F4.6: instalación y owner del repo si vive en la organización de la empresa. */
  repoInstallation: { installationId: bigint | null; owner: string | null };
  headSha: string | null;
  input: DefenseBankInput;
}

/**
 * Banco de preguntas de la defensa (tarea `defense_bank`): corre `defense-bank@1` con la IA de la
 * defensa, verifica cada ancla contra el snapshot (archivos del repo en el SHA entregado o
 * secciones de la entrega), elige 3 y guarda todo. Sin 3 anclas verificadas, o si la IA no está
 * disponible (cuota, tope, salida inválida tras reintentos), el banco queda UNAVAILABLE con un
 * código controlado. Idempotente por intento: una tarea vieja no hace nada.
 */
@Injectable()
export class DefenseBankProcessor implements OnModuleInit {
  private readonly logger = new Logger('DefenseBank');

  constructor(
    private readonly db: DbService,
    private readonly queue: JobQueue,
    private readonly github: GitHubGateway,
    private readonly storage: StorageService,
    private readonly ai: DefenseAi,
  ) {}

  onModuleInit(): void {
    this.queue.register<GenerateDefenseBankJob>({
      name: DEFENSE_BANK_JOB,
      route: DEFENSE_BANK_ROUTE,
      schema: generateDefenseBankJobSchema,
      attempts: DEFENSE_BANK_ATTEMPTS,
      handle: (job) => this.process(job),
      isRetryable: isRetryableBankFailure,
      onFailure: (job, error) => this.markUnavailable(job, failureCode(error)),
    });
  }

  enqueue(organizationId: string, bankId: string, attempt: number): Promise<void> {
    return this.queue.enqueue(
      DEFENSE_BANK_JOB,
      { organizationId, bankId, attempt } satisfies GenerateDefenseBankJob,
      { dedupeKey: `defense-bank-${bankId}-${String(attempt)}` },
    );
  }

  /**
   * Crea el banco (PENDING) de una entrevista que acaba de entrar en DEFENSE y encola su
   * generación. Idempotente: si ya existe, solo reencola un banco PENDING.
   */
  async ensureBank(organizationId: string, interviewId: string): Promise<void> {
    const pending = await this.db.asOrg(organizationId, async (tx) => {
      const interview = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { status: true, job: { select: { category: true, template: true } } },
      });
      if (interview?.status !== 'DEFENSE') return null;
      const template: ChallengeTemplateKey = interview.job.template;
      await tx.defenseBank.createMany({
        data: [
          {
            organizationId,
            interviewId,
            mode: defenseModeForTemplate(template),
            personaKind: defensePersonaKindFor(interview.job.category),
          },
        ],
        skipDuplicates: true,
      });
      const bank = await tx.defenseBank.findUniqueOrThrow({
        where: { interviewId },
        select: { id: true, status: true, attempt: true },
      });
      return bank.status === 'PENDING' ? bank : null;
    });
    if (pending !== null) await this.enqueue(organizationId, pending.id, pending.attempt);
  }

  async process(job: GenerateDefenseBankJob): Promise<void> {
    const ctx = await this.load(job);
    if (ctx === null) return;

    const result = await this.ai.bank(ctx.input, {
      organizationId: job.organizationId,
      correlationId: bankCorrelationId(job.bankId, job.attempt),
      interviewId: ctx.bank.interviewId,
    });
    // La IA ya validó con el esquema; se revalida porque aquí se decide qué se guarda.
    const output = defenseBankOutputSchema.safeParse(result.data);
    if (!output.success) throw new AiError('invalid_output', 'Defense bank failed validation');

    // Snapshot de código: solo rutas citadas, bajadas del SHA entregado (nunca de una URL externa).
    const files = new Map<string, SnapshotFile>();
    if (ctx.input.mode === 'code' && ctx.repoFullName !== null && ctx.headSha !== null) {
      const paths = pathsToFetch(output.data);
      const fetched: (SnapshotFile | null)[] = [];
      const github = gatewayForRepo(this.github, ctx.repoInstallation);
      for (const path of paths) {
        try {
          assertRepoPath(path);
        } catch {
          fetched.push(null);
          continue;
        }
        const raw = await github.getFileContent(ctx.repoFullName, path, ctx.headSha);
        fetched.push(raw === null ? null : capFile(path, raw));
      }
      for (const file of capTotal(fetched)) if (file !== null) files.set(file.path, file);
    }
    const verified = verifyBank(output.data, {
      mode: ctx.input.mode,
      files,
      sections: ctx.input.sections ?? [],
    });
    const enough = selectedQuestions(verified.questions).length >= DEFENSE_QUESTIONS;

    let snapshotKey: string | null = null;
    const snapshotFiles = verified.usedPaths.flatMap((path) => {
      const file = files.get(path);
      return file === undefined
        ? []
        : [{ path, bytes: file.bytes, lines: file.lines, truncated: file.truncated }];
    });
    if (enough && ctx.input.mode === 'code') {
      snapshotKey = defenseSnapshotKey({
        organizationId: job.organizationId,
        interviewId: ctx.bank.interviewId,
        bankId: job.bankId,
        attempt: job.attempt,
      });
      const snapshot: DefenseSnapshot = defenseSnapshotSchema.parse({
        mode: 'code',
        sha: ctx.headSha,
        files: verified.usedPaths.flatMap((path) => {
          const file = files.get(path);
          return file === undefined
            ? []
            : [{ path, content: file.content, lines: file.lines, truncated: file.truncated }];
        }),
      });
      await this.storage.put({
        key: snapshotKey,
        body: new TextEncoder().encode(JSON.stringify(snapshot)),
        contentType: 'application/json',
      });
    }

    await this.db.asOrg(job.organizationId, async (tx) => {
      const current = await tx.defenseBank.findUnique({
        where: { id: job.bankId },
        select: { attempt: true, status: true },
      });
      if (current?.attempt !== job.attempt || current.status !== 'GENERATING') return;
      const aiCalls = await tx.aiCall.findMany({
        where: { correlationId: bankCorrelationId(job.bankId, job.attempt) },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: 20,
      });
      await tx.defenseBank.update({
        where: { id: job.bankId },
        data: {
          status: enough ? 'READY' : 'UNAVAILABLE',
          questions: verified.questions,
          discarded: verified.discarded,
          snapshotKey,
          snapshotFiles: enough ? snapshotFiles : [],
          headSha: ctx.headSha,
          promptRef: result.promptRef,
          provider: result.provider,
          model: result.model,
          aiCallIds: aiCalls.map((c) => c.id),
          failureReason: enough ? null : 'not_enough_questions',
          generatedAt: new Date(),
        },
      });
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: enough ? 'defense_bank.ready' : 'defense_bank.unavailable',
        targetType: 'Interview',
        targetId: ctx.bank.interviewId,
        after: {
          bankId: job.bankId,
          attempt: job.attempt,
          discarded: verified.discarded,
          promptRef: result.promptRef,
          ...(enough ? {} : { reason: 'not_enough_questions' }),
        },
      });
    });
  }

  /** Lee el contexto y marca GENERATING. null si la tarea es vieja o ya no aplica. */
  private load(job: GenerateDefenseBankJob): Promise<BankContext | null> {
    return this.db.asOrg(job.organizationId, async (tx) => {
      const bank = await tx.defenseBank.findUnique({
        where: { id: job.bankId },
        select: {
          id: true,
          interviewId: true,
          attempt: true,
          status: true,
          mode: true,
          personaKind: true,
        },
      });
      if (bank?.attempt !== job.attempt) return null;
      if (bank.status !== 'PENDING' && bank.status !== 'GENERATING') return null;
      const interview = await tx.interview.findUniqueOrThrow({
        where: { id: bank.interviewId },
        select: {
          status: true,
          job: {
            select: {
              title: true,
              level: true,
              stack: true,
              language: true,
              aiAllowed: true,
              template: true,
              challenge: { select: { title: true, businessContext: true } },
            },
          },
        },
      });
      if (interview.status !== 'DEFENSE') return null;
      const grade = await tx.grade.findUnique({
        where: { interviewId: bank.interviewId },
        select: {
          id: true,
          status: true,
          attempt: true,
          score: true,
          parts: true,
          tests: true,
          review: true,
          rubric: true,
          casePart: true,
          diff: true,
          headSha: true,
        },
      });
      const mode = defenseModeSchema.parse(bank.mode);
      const template: ChallengeTemplateKey = interview.job.template;
      let code: DefenseBankInput['code'] = null;
      let sections: DefenseBankInput['sections'] = null;
      let repoFullName: string | null = null;
      let repoInstallation: BankContext['repoInstallation'] = { installationId: null, owner: null };
      if (mode === 'code') {
        const diff = gradeDiffSchema.safeParse(grade?.diff);
        const comments =
          grade === null
            ? []
            : await tx.codeReviewComment.findMany({
                where: { gradeId: grade.id, attempt: grade.attempt },
                orderBy: [{ path: 'asc' }, { line: 'asc' }],
                take: 30,
                select: { path: true, line: true, severity: true, title: true, body: true },
              });
        code = {
          files: diff.success ? diff.data.files : [],
          truncated: diff.success ? diff.data.truncated : false,
          comments,
        };
        const repo = await tx.candidateRepo.findUnique({
          where: { interviewId: bank.interviewId },
          select: { repoFullName: true, installationId: true, owner: true },
        });
        repoFullName = repo?.repoFullName ?? null;
        if (repo !== null) {
          repoInstallation = { installationId: repo.installationId, owner: repo.owner };
        }
      } else {
        const deliverable = await tx.deliverable.findUnique({
          where: { interviewId: bank.interviewId },
          select: { content: true },
        });
        sections = submissionSections(template, deliverable?.content ?? null);
      }
      await tx.defenseBank.updateMany({
        where: { id: bank.id, attempt: job.attempt, status: { in: ['PENDING', 'GENERATING'] } },
        data: { status: 'GENERATING' },
      });
      const j = interview.job;
      return {
        bank,
        repoFullName,
        repoInstallation,
        headSha: grade?.headSha ?? null,
        input: {
          language: j.language,
          mode,
          personaKind: defensePersonaKindSchema.parse(bank.personaKind),
          template,
          job: { title: j.title, level: j.level, stack: j.stack },
          aiAllowed: j.aiAllowed,
          challenge: {
            title: j.challenge?.title ?? j.title,
            context: j.challenge?.businessContext ?? '',
          },
          gradeFindings: grade === null ? [] : gradeFindings(grade),
          code,
          sections,
        },
      };
    });
  }

  /** Sin más reintentos: UNAVAILABLE con un código controlado (nunca el mensaje del proveedor). */
  async markUnavailable(job: GenerateDefenseBankJob, reason: string): Promise<void> {
    await this.db.asOrg(job.organizationId, async (tx) => {
      const updated = await tx.defenseBank.updateMany({
        where: { id: job.bankId, attempt: job.attempt, status: { in: ['PENDING', 'GENERATING'] } },
        data: { status: 'UNAVAILABLE', failureReason: reason },
      });
      if (updated.count === 0) return;
      const bank = await tx.defenseBank.findUniqueOrThrow({
        where: { id: job.bankId },
        select: { interviewId: true },
      });
      await audit(tx, {
        organizationId: job.organizationId,
        actorId: null,
        action: 'defense_bank.unavailable',
        targetType: 'Interview',
        targetId: bank.interviewId,
        after: { bankId: job.bankId, attempt: job.attempt, reason },
      });
      await notifyInterview(tx, {
        organizationId: job.organizationId,
        interviewId: bank.interviewId,
        type: 'EVALUATION_FAILED',
        stage: 'defense',
      });
    });
    this.logger.warn(`Defense bank unavailable (${reason})`);
  }
}

/** Código controlado del fallo (AiError o GitHub); nunca el texto del error. */
export function failureCode(error: unknown): string {
  if (error instanceof AiError) return error.code;
  if (error instanceof GitHubError) return 'github_unavailable';
  return 'internal_error';
}
