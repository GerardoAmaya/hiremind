import {
  AiError,
  type AiCallRecorder,
  type AiRunContext,
  type AiRunResult,
  type AiService,
  type AiTask,
  type StructuredRequest,
} from '@hiremind/ai';
import {
  behavioralEvaluationSchema,
  candidateProfileExtractionSchema,
  candidateProfileSchema,
  generatedAccountingCaseSchema,
  generatedAuditCaseSchema,
  generatedChallengeSchema,
  generatedHrCaseSchema,
  generatedOrgRepoChallengeSchema,
  generatedOwnStoryTestsSchema,
  generatedProductCaseSchema,
  generatedQaChallengeSchema,
  jobDraftSchema,
  type BehavioralEvaluation,
  type CandidateProfile,
  type CandidateProfileExtraction,
  type GeneratedAccountingCase,
  type GeneratedAuditCase,
  type GeneratedChallenge,
  type GeneratedHrCase,
  type GeneratedOrgRepoChallenge,
  type GeneratedOwnStoryTests,
  type GeneratedProductCase,
  type GeneratedQaChallenge,
  type JobDraft,
} from '@hiremind/shared';
import { aiRequestBuilders, type AiRequestBuilders } from '../ai/ai.providers.js';

/** Respuesta programada: un valor (se valida con el esquema) o un error controlado. */
export type FakeAiResponse = unknown;
type Handler = (request: StructuredRequest<unknown>) => FakeAiResponse;

/**
 * Doble de AiService para tests: sin red, valida la salida con el esquema de la petición y
 * registra cada llamada en AiCall como el servicio real.
 */
export class FakeAiService implements AiService {
  recorder: AiCallRecorder | undefined;
  readonly calls: { task: AiTask; organizationId: string | null }[] = [];
  private readonly handlers = new Map<AiTask, Handler[]>();
  private readonly defaults = new Map<AiTask, Handler>();

  /** Respuesta fija para todas las llamadas de la tarea. */
  respond(task: AiTask, handler: Handler): void {
    this.defaults.set(task, handler);
  }

  /** Respuestas en orden para las próximas llamadas (luego vuelve a la fija). */
  queue(task: AiTask, ...handlers: Handler[]): void {
    this.handlers.set(task, [...(this.handlers.get(task) ?? []), ...handlers]);
  }

  reset(): void {
    this.handlers.clear();
    this.defaults.clear();
    this.calls.length = 0;
  }

  async run<T>(request: StructuredRequest<T>, context: AiRunContext): Promise<T> {
    return (await this.runDetailed(request, context)).data;
  }

  async runDetailed<T>(
    request: StructuredRequest<T>,
    context: AiRunContext,
  ): Promise<AiRunResult<T>> {
    this.calls.push({ task: request.task, organizationId: context.organizationId });
    const handler = this.handlers.get(request.task)?.shift() ?? this.defaults.get(request.task);
    let errorCode: AiError['code'] | null = null;
    try {
      if (handler === undefined) throw new AiError('provider_unavailable', 'No fake response');
      const parsed = request.schema.safeParse(handler(request));
      if (!parsed.success) throw new AiError('invalid_output', 'Fake output failed validation');
      return { data: parsed.data, provider: 'fake', model: 'fake-model' };
    } catch (error) {
      errorCode = error instanceof AiError ? error.code : 'provider_unavailable';
      throw error;
    } finally {
      await this.recorder?.record({
        organizationId: context.organizationId,
        task: request.task,
        provider: 'fake',
        model: 'fake-model',
        promptRef: request.promptRef,
        inputTokens: 100,
        outputTokens: 50,
        costUsd: 0.001,
        latencyMs: 5,
        success: errorCode === null,
        errorCode,
        correlationId: context.correlationId ?? null,
        jobId: context.jobId ?? null,
        interviewId: context.interviewId ?? null,
      });
    }
  }
}

/** Constructores de prueba: sin prompts reales (esos viven en packages/ai/prompts). */
export const fakeAiRequests: AiRequestBuilders = {
  cvProfile: ({ pdf }): StructuredRequest<CandidateProfile> => ({
    task: 'cv_profile',
    promptRef: 'test-cv-profile@1',
    system: 'test',
    user: 'test',
    document: { mimeType: 'application/pdf', data: pdf },
    schema: candidateProfileSchema,
  }),
  candidateProfileImport: ({ pdf, links }): StructuredRequest<CandidateProfileExtraction> => ({
    task: 'candidate_profile_import',
    promptRef: 'test-candidate-account-profile@1',
    system: 'test',
    // Los hipervínculos del PDF, uno por línea (los tests verifican que llegan a la petición).
    user: links.map((link) => `${link.url} ${link.text ?? ''}`.trim()).join('\n'),
    document: { mimeType: 'application/pdf', data: pdf },
    schema: candidateProfileExtractionSchema,
  }),
  jobDraft: (input): StructuredRequest<JobDraft> => ({
    task: 'job_draft',
    promptRef: 'test-job-draft@1',
    system: 'test',
    user: input.brief,
    schema: jobDraftSchema,
  }),
  behavioralEval: (input): StructuredRequest<BehavioralEvaluation> => ({
    task: 'behavioral_eval',
    promptRef: 'test-behavioral-eval@1',
    system: 'test',
    user: input.segments.map((s, i) => `[${String(i)}] ${s.speaker}: ${s.text}`).join('\n'),
    schema: behavioralEvaluationSchema,
  }),
  challengeGen: (input): StructuredRequest<GeneratedChallenge> => ({
    task: 'challenge_gen',
    promptRef: 'test-challenge-gen@1',
    system: 'test',
    // El diagnóstico del intento anterior viaja en el mensaje (los tests lo inspeccionan).
    user: `${input.job.title}\n${input.previousFailure ?? ''}`,
    schema: generatedChallengeSchema,
  }),
  qaChallengeGen: (input): StructuredRequest<GeneratedQaChallenge> => ({
    task: 'challenge_gen_qa',
    promptRef: 'test-challenge-gen-qa@1',
    system: 'test',
    user: `${input.job.title}\n${input.previousFailure ?? ''}`,
    schema: generatedQaChallengeSchema,
  }),
  productCaseGen: (input): StructuredRequest<GeneratedProductCase> => ({
    task: 'challenge_gen_product',
    promptRef: 'test-challenge-gen-product@1',
    system: 'test',
    user: `${input.job.title}\n${input.previousFailure ?? ''}`,
    schema: generatedProductCaseSchema,
  }),
  accountingCaseGen: (input): StructuredRequest<GeneratedAccountingCase> => ({
    task: 'challenge_gen_accounting',
    promptRef: 'test-challenge-gen-accounting@1',
    system: 'test',
    user: `${input.job.title}\n${input.previousFailure ?? ''}`,
    schema: generatedAccountingCaseSchema,
  }),
  auditCaseGen: (input): StructuredRequest<GeneratedAuditCase> => ({
    task: 'challenge_gen_audit',
    promptRef: 'test-challenge-gen-audit@1',
    system: 'test',
    user: `${input.job.title}\n${input.previousFailure ?? ''}`,
    schema: generatedAuditCaseSchema,
  }),
  hrCaseGen: (input): StructuredRequest<GeneratedHrCase> => ({
    task: 'challenge_gen_hr',
    promptRef: 'test-challenge-gen-hr@1',
    system: 'test',
    user: `${input.job.title}\n${input.previousFailure ?? ''}`,
    schema: generatedHrCaseSchema,
  }),
  orgRepoChallengeGen: (input): StructuredRequest<GeneratedOrgRepoChallenge> => ({
    task: 'challenge_gen_org_repo',
    promptRef: 'test-org-repo-challenge@1',
    system: 'test',
    user: `${input.repo.fullName}\n${input.repo.files.map((f) => f.path).join(',')}\n${input.previousFailure ?? ''}`,
    schema: generatedOrgRepoChallengeSchema,
  }),
  orgRepoStoryTestsGen: (input): StructuredRequest<GeneratedOwnStoryTests> => ({
    task: 'challenge_gen_org_repo',
    promptRef: 'test-org-repo-story-tests@1',
    system: 'test',
    user: `${input.repo.fullName}\n${input.stories.map((s) => `${s.key}:${s.title}`).join('|')}\n${input.previousFailure ?? ''}`,
    schema: generatedOwnStoryTestsSchema,
  }),
  // F5: los constructores reales son puros (sin red); los tests inspeccionan su `user`.
  codeReview: (input) => aiRequestBuilders.codeReview(input),
  productGrade: (input) => aiRequestBuilders.productGrade(input),
  hrGrade: (input) => aiRequestBuilders.hrGrade(input),
  caseWritingGrade: (input) => aiRequestBuilders.caseWritingGrade(input),
  bugReportMatch: (input) => aiRequestBuilders.bugReportMatch(input),
  // F6: constructores reales (puros, sin red).
  defenseBank: (input) => aiRequestBuilders.defenseBank(input),
  defenseEval: (input) => aiRequestBuilders.defenseEval(input),
  // Modo TECHNICAL_INTERVIEW: constructores reales (puros, sin red).
  technicalQuestions: (input) => aiRequestBuilders.technicalQuestions(input),
  behavioralQuestions: (input) => aiRequestBuilders.behavioralQuestions(input),
  technicalEval: (input) => aiRequestBuilders.technicalEval(input),
};

export const SAMPLE_PROFILE: CandidateProfile = {
  headline: 'Backend developer',
  yearsOfExperience: 4,
  seniority: 'MID',
  skills: ['TypeScript', 'PostgreSQL'],
  languages: ['es', 'en'],
  experience: [{ company: 'Ficticia S.A.', role: 'Developer', years: 4, highlights: ['APIs'] }],
  summary: 'Fictional profile for tests.',
};

export const SAMPLE_DRAFT: JobDraft = {
  title: 'Backend Engineer',
  description: 'Build and maintain REST APIs with NestJS and PostgreSQL.',
  level: 'MID',
  stack: ['TypeScript', 'NestJS'],
  template: 'API',
};

/** PDF mínimo válido (magic bytes %PDF-). */
export function tinyPdf(text = 'CV'): Uint8Array {
  return new TextEncoder().encode(
    `%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% ${text}\ntrailer<</Root 1 0 R>>\n%%EOF\n`,
  );
}
