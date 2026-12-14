import { Inject, Injectable, Logger, type Provider } from '@nestjs/common';
import {
  AiError,
  buildAccountingCaseGenRequest,
  buildAuditCaseGenRequest,
  buildBehavioralEvalRequest,
  buildBugReportMatchRequest,
  buildCaseWritingGradeRequest,
  buildChallengeGenRequest,
  buildCodeReviewRequest,
  buildDefenseBankRequest,
  buildDefenseEvalRequest,
  buildTechnicalEvalRequest,
  buildBehavioralQuestionsRequest,
  buildTechnicalQuestionsRequest,
  type TechnicalEvalInput,
  type BehavioralQuestionsInput,
  type TechnicalQuestionsInput,
  buildHrGradeRequest,
  buildProductGradeRequest,
  buildCvProfileRequest,
  buildCandidateAccountProfileRequest,
  buildHrCaseGenRequest,
  buildOrgRepoChallengeRequest,
  buildOrgRepoStoryTestsRequest,
  type OrgRepoChallengeGenInput,
  type OrgRepoStoryTestsInput,
  buildJobDraftRequest,
  buildProductCaseGenRequest,
  buildQaChallengeGenRequest,
  createAiService,
  createLlmProviders,
  routesForProviders,
  type AiCallRecord,
  type AiCallRecorder,
  type AiService,
  type BehavioralEvalInput,
  type BugReportMatchInput,
  type CaseWritingInput,
  type ChallengeGenInput,
  type CodeReviewInput,
  type DefenseBankInput,
  type DefenseEvalInput,
  type HrGradeInput,
  type ProductGradeInput,
  type ProductCaseGenInput,
  type QaChallengeGenInput,
  type RoleCaseGenInput,
  type StructuredRequest,
} from '@hiremind/ai';
import type {
  ApiEnv,
  BehavioralEvaluation,
  BugReportMatchOutput,
  CandidateProfile,
  CandidateProfileExtraction,
  CodeReviewOutput,
  DefenseBankOutput,
  DefenseEvaluation,
  HrGradeOutput,
  RubricGradeOutput,
  GeneratedAccountingCase,
  GeneratedAuditCase,
  GeneratedChallenge,
  GeneratedHrCase,
  GeneratedOrgRepoChallenge,
  GeneratedOwnStoryTests,
  GeneratedProductCase,
  GeneratedQaChallenge,
  JobDraft,
  JobDraftRequest,
  TechnicalInterviewEvaluation,
  BehavioralQuestionsOutput,
  TechnicalQuestionsOutput,
} from '@hiremind/shared';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { DemoAwareAiService } from '../demo/demo-ai.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';

/** Fachada de IA (`AiService` de packages/ai): elige proveedor, aplica el tope global y registra. */
export const AI_SERVICE = Symbol('AI_SERVICE');
/** Constructores de las peticiones por tarea (prompts versionados de packages/ai/prompts). */
export const AI_REQUESTS = Symbol('AI_REQUESTS');
/** Registro de llamadas en la tabla AiCall, para pasarlo a `createAiService`. */
export const AI_CALL_RECORDER = Symbol('AI_CALL_RECORDER');

/**
 * Una función por tarea. La API nunca escribe prompts: solo pide la petición ya armada a
 * packages/ai y la ejecuta con AiService.
 */
export interface AiRequestBuilders {
  cvProfile(input: { pdf: Uint8Array }): StructuredRequest<CandidateProfile>;
  /** Cuentas de candidato: propuesta de perfil propio desde su CV (la persona la revisa). */
  candidateProfileImport(input: {
    pdf: Uint8Array;
    /** Hipervínculos del PDF ya filtrados por la API (nunca se visitan). */
    links: readonly { url: string; text: string | null }[];
  }): StructuredRequest<CandidateProfileExtraction>;
  jobDraft(input: JobDraftRequest): StructuredRequest<JobDraft>;
  behavioralEval(input: BehavioralEvalInput): StructuredRequest<BehavioralEvaluation>;
  challengeGen(input: ChallengeGenInput): StructuredRequest<GeneratedChallenge>;
  /** F4.5: reto QA (app con fallas sembradas) y caso de Product Owner. */
  qaChallengeGen(input: QaChallengeGenInput): StructuredRequest<GeneratedQaChallenge>;
  productCaseGen(input: ProductCaseGenInput): StructuredRequest<GeneratedProductCase>;
  /** F4.5b: escenarios CASE (contabilidad, auditoría) y caso de RRHH. */
  accountingCaseGen(input: RoleCaseGenInput): StructuredRequest<GeneratedAccountingCase>;
  auditCaseGen(input: RoleCaseGenInput): StructuredRequest<GeneratedAuditCase>;
  hrCaseGen(input: RoleCaseGenInput): StructuredRequest<GeneratedHrCase>;
  /** F4.6: reto sobre el repo propio de la empresa. */
  orgRepoChallengeGen(
    input: OrgRepoChallengeGenInput,
  ): StructuredRequest<GeneratedOrgRepoChallenge>;
  /** F4.6 · Reto propio nivel 1: solo tests (+ referencia) para las HUs de la empresa. */
  orgRepoStoryTestsGen(input: OrgRepoStoryTestsInput): StructuredRequest<GeneratedOwnStoryTests>;
  /** F5: code review, rúbricas (PRODUCT, HR, redacción de CASE) y BUGS.md de QA. */
  codeReview(input: CodeReviewInput): StructuredRequest<CodeReviewOutput>;
  productGrade(input: ProductGradeInput): StructuredRequest<RubricGradeOutput>;
  hrGrade(input: HrGradeInput): StructuredRequest<HrGradeOutput>;
  caseWritingGrade(input: CaseWritingInput): StructuredRequest<RubricGradeOutput>;
  bugReportMatch(input: BugReportMatchInput): StructuredRequest<BugReportMatchOutput>;
  /** F6: banco de preguntas de la defensa y su evaluación. */
  defenseBank(input: DefenseBankInput): StructuredRequest<DefenseBankOutput>;
  defenseEval(input: DefenseEvalInput): StructuredRequest<DefenseEvaluation>;
  /** Modo TECHNICAL_INTERVIEW: preguntas fijas de la vacante y evaluación de la entrevista. */
  technicalQuestions(input: TechnicalQuestionsInput): StructuredRequest<TechnicalQuestionsOutput>;
  behavioralQuestions(
    input: BehavioralQuestionsInput,
  ): StructuredRequest<BehavioralQuestionsOutput>;
  technicalEval(input: TechnicalEvalInput): StructuredRequest<TechnicalInterviewEvaluation>;
}

const notConfigured = (): AiError => new AiError('provider_unavailable', 'AI not configured');

/**
 * Mientras `createAiService` y los prompts de F2 no estén conectados, toda tarea de IA falla de
 * forma controlada (503 ai_unavailable). La integración solo reemplaza estas dos fábricas.
 */
export function createUnconfiguredAiService(): AiService {
  return {
    run: () => Promise.reject(notConfigured()),
    runDetailed: () => Promise.reject(notConfigured()),
  };
}

export function createUnconfiguredAiRequests(): AiRequestBuilders {
  return {
    cvProfile: () => {
      throw notConfigured();
    },
    candidateProfileImport: () => {
      throw notConfigured();
    },
    jobDraft: () => {
      throw notConfigured();
    },
    behavioralEval: () => {
      throw notConfigured();
    },
    challengeGen: () => {
      throw notConfigured();
    },
    qaChallengeGen: () => {
      throw notConfigured();
    },
    productCaseGen: () => {
      throw notConfigured();
    },
    accountingCaseGen: () => {
      throw notConfigured();
    },
    auditCaseGen: () => {
      throw notConfigured();
    },
    hrCaseGen: () => {
      throw notConfigured();
    },
    orgRepoChallengeGen: () => {
      throw notConfigured();
    },
    orgRepoStoryTestsGen: () => {
      throw notConfigured();
    },
    codeReview: () => {
      throw notConfigured();
    },
    productGrade: () => {
      throw notConfigured();
    },
    hrGrade: () => {
      throw notConfigured();
    },
    caseWritingGrade: () => {
      throw notConfigured();
    },
    bugReportMatch: () => {
      throw notConfigured();
    },
    defenseBank: () => {
      throw notConfigured();
    },
    defenseEval: () => {
      throw notConfigured();
    },
    technicalQuestions: () => {
      throw notConfigured();
    },
    behavioralQuestions: () => {
      throw notConfigured();
    },
    technicalEval: () => {
      throw notConfigured();
    },
  };
}

/** AiCallRecorder sobre Prisma. Cada fila queda en la empresa de la llamada (RLS). */
@Injectable()
export class PrismaAiCallRecorder implements AiCallRecorder {
  constructor(private readonly db: DbService) {}

  async record(call: AiCallRecord): Promise<void> {
    const data = {
      task: call.task,
      provider: call.provider,
      model: call.model,
      promptRef: call.promptRef,
      inputTokens: call.inputTokens,
      outputTokens: call.outputTokens,
      costUsd: call.costUsd,
      latencyMs: Math.round(call.latencyMs),
      success: call.success,
      errorCode: call.errorCode,
      // F5: solo un id opaco (p. ej. `grade:<uuid>`), acotado.
      correlationId: call.correlationId?.slice(0, 80) ?? null,
      // Atribución del gasto: ids opacos sin FK (el historial sobrevive a los borrados).
      jobId: call.jobId ?? null,
      interviewId: call.interviewId ?? null,
    };
    if (call.organizationId === null) {
      // createMany: sin RETURNING. La política de lectura de AiCall no deja ver filas sin empresa
      // (solo el agregado del tope global), así que un create con RETURNING sería rechazado.
      await this.db.withoutOrg((tx) =>
        tx.aiCall.createMany({ data: [{ ...data, organizationId: null }] }),
      );
      return;
    }
    await this.db.asOrg(call.organizationId, (tx) =>
      tx.aiCall.create({ data: { ...data, organizationId: call.organizationId } }),
    );
  }

  monthToDateCostUsd(): Promise<number> {
    const now = new Date();
    return this.db.aiCostSince(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  }
}

/**
 * Cuota diaria de llamadas de IA por empresa (además del tope global de gasto de AiService).
 * Cuenta todas las llamadas del día UTC, exitosas o no, para que reintentar no la evada.
 */
@Injectable()
export class AiQuotaService {
  constructor(
    private readonly db: DbService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly policy: OrgPolicyService,
  ) {}

  /**
   * F8: además de la cuota diaria, la empresa no puede estar suspendida y su gasto del mes debe
   * estar por debajo de su tope (alerta al 80 %, corte al 100 %; ver OrgPolicyService).
   */
  async assertAvailable(orgId: string): Promise<void> {
    await this.policy.assertAiAvailable(orgId);
    const now = new Date();
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const used = await this.db.asOrg(orgId, (tx) =>
      tx.aiCall.count({ where: { createdAt: { gte: since } } }),
    );
    if (used >= this.env.AI_DAILY_CALLS_PER_ORG) {
      throw new AiError('quota_exceeded', 'Daily AI quota reached');
    }
  }
}

/**
 * AiService real: Gemini (capa gratuita) por defecto y Claude solo si hay key, para las tareas de
 * alto valor (evaluación conductual, con Gemini de respaldo). Sin key de Gemini o con presupuesto
 * 0, la IA queda apagada de forma controlada (503 ai_unavailable).
 */
export function createConfiguredAiService(env: ApiEnv, recorder: AiCallRecorder): AiService {
  if (!env.GEMINI_API_KEY || env.AI_MONTHLY_BUDGET_USD <= 0) return createUnconfiguredAiService();
  const logger = new Logger('AiService');
  const providers = createLlmProviders({
    geminiApiKey: env.GEMINI_API_KEY,
    geminiTextModel: env.GEMINI_TEXT_MODEL,
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    anthropicModel: env.ANTHROPIC_MODEL,
    anthropicChallengeModel: env.ANTHROPIC_CHALLENGE_MODEL,
  });
  return createAiService({
    providers,
    routes: routesForProviders(providers),
    recorder,
    monthlyBudgetUsd: env.AI_MONTHLY_BUDGET_USD,
    logger: {
      warn: (message: string) => {
        logger.warn(message);
      },
    },
  });
}

export const aiRequestBuilders: AiRequestBuilders = {
  cvProfile: (input) => buildCvProfileRequest(input),
  candidateProfileImport: (input) => buildCandidateAccountProfileRequest(input),
  jobDraft: (input) => buildJobDraftRequest(input),
  behavioralEval: (input) => buildBehavioralEvalRequest(input),
  challengeGen: (input) => buildChallengeGenRequest(input),
  qaChallengeGen: (input) => buildQaChallengeGenRequest(input),
  productCaseGen: (input) => buildProductCaseGenRequest(input),
  accountingCaseGen: (input) => buildAccountingCaseGenRequest(input),
  auditCaseGen: (input) => buildAuditCaseGenRequest(input),
  hrCaseGen: (input) => buildHrCaseGenRequest(input),
  orgRepoChallengeGen: (input) => buildOrgRepoChallengeRequest(input),
  orgRepoStoryTestsGen: (input) => buildOrgRepoStoryTestsRequest(input),
  codeReview: (input) => buildCodeReviewRequest(input),
  productGrade: (input) => buildProductGradeRequest(input),
  hrGrade: (input) => buildHrGradeRequest(input),
  caseWritingGrade: (input) => buildCaseWritingGradeRequest(input),
  bugReportMatch: (input) => buildBugReportMatchRequest(input),
  defenseBank: (input) => buildDefenseBankRequest(input),
  defenseEval: (input) => buildDefenseEvalRequest(input),
  technicalQuestions: (input) => buildTechnicalQuestionsRequest(input),
  behavioralQuestions: (input) => buildBehavioralQuestionsRequest(input),
  technicalEval: (input) => buildTechnicalEvalRequest(input),
};

export interface AiProviderOverrides {
  aiService?: AiService;
  aiRequests?: AiRequestBuilders;
}

/** Proveedores de IA de la app. Los tests inyectan fakes con `overrides`. */
export function aiProviders(overrides: AiProviderOverrides = {}): Provider[] {
  return [
    { provide: AI_CALL_RECORDER, useClass: PrismaAiCallRecorder },
    {
      provide: AI_SERVICE,
      inject: [API_ENV, AI_CALL_RECORDER, OrgPolicyService],
      // F8: toda llamada de una empresa demo se queda en el modo demo (nunca llega al proveedor).
      useFactory: (env: ApiEnv, recorder: AiCallRecorder, policy: OrgPolicyService) =>
        new DemoAwareAiService(
          overrides.aiService ?? createConfiguredAiService(env, recorder),
          (id) => policy.isDemo(id),
        ),
    },
    {
      provide: AI_REQUESTS,
      useFactory: () => overrides.aiRequests ?? aiRequestBuilders,
    },
    AiQuotaService,
  ];
}
