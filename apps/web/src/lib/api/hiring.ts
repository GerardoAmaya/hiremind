import {
  candidateListSchema,
  candidateSchema,
  candidateSummarySchema,
  interviewDetailSchema,
  interviewListSchema,
  interviewSchema,
  interviewSummarySchema,
  jobDraftSchema,
  jobListSchema,
  jobSchema,
  jobSummarySchema,
  personaListSchema,
  signedUrlSchema,
  behavioralQuestionRegenerateResponseSchema,
  behavioralQuestionsGenerateResponseSchema,
  technicalQuestionRegenerateResponseSchema,
  technicalQuestionsGenerateResponseSchema,
  type Candidate,
  type CandidateInput,
  type CandidateListItem,
  type CandidateSummary,
  type HiringDecision,
  type Interview,
  type InterviewLane,
  type InterviewSummary,
  type InterviewDecisionInput,
  type InterviewDetail,
  type InterviewInput,
  type Job,
  type JobDraft,
  type JobDraftRequest,
  type JobInput,
  type JobPatch,
  type JobSummary,
  type Page,
  type Persona,
  type SignedUrl,
  type BehavioralQuestionRegenerateRequest,
  type BehavioralQuestionRegenerateResponse,
  type BehavioralQuestionsGenerateRequest,
  type BehavioralQuestionsGenerateResponse,
  type TechnicalQuestionRegenerateRequest,
  type TechnicalQuestionRegenerateResponse,
  type TechnicalQuestionsGenerateRequest,
  type TechnicalQuestionsGenerateResponse,
  platformAiSpendSchema,
  type PlatformAiSpend,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';
import { collectPages, toQuery, type PageParams } from './page-query';

/** Filtros de la lista de entrevistas (ver interviewListQuerySchema). */
export interface InterviewListParams extends PageParams {
  readonly lane?: InterviewLane | undefined;
  readonly decision?: HiringDecision | undefined;
  readonly candidateId?: string | undefined;
  readonly jobId?: string | undefined;
}

export interface CandidateListParams extends PageParams {
  readonly includeArchived?: boolean | undefined;
  readonly q?: string | undefined;
}

export interface JobListParams extends PageParams {
  readonly status?: Job['status'] | undefined;
  /** Búsqueda por título. */
  readonly q?: string | undefined;
}

const seg = encodeURIComponent;

/** Endpoints de empresa del contrato F2 (vacantes, personas, candidatos, entrevistas). */
export function createHiringApi(client: ApiClient = apiClient) {
  const org = (orgId: string) => `/orgs/${seg(orgId)}`;
  const api = {
    async listPersonas(orgId: string, signal?: AbortSignal): Promise<Persona[]> {
      const list = await client.json(`${org(orgId)}/personas`, {
        schema: personaListSchema,
        signal,
      });
      return list.items;
    },

    draftJob(orgId: string, body: JobDraftRequest, signal?: AbortSignal): Promise<JobDraft> {
      return client.json(`${org(orgId)}/jobs/draft`, { body, schema: jobDraftSchema, signal });
    },
    /** Modo TECHNICAL_INTERVIEW: la IA propone 3-8 preguntas con sus puntos esperados. */
    generateTechnicalQuestions(
      orgId: string,
      body: TechnicalQuestionsGenerateRequest,
      signal?: AbortSignal,
    ): Promise<TechnicalQuestionsGenerateResponse> {
      return client.json(`${org(orgId)}/jobs/technical-questions/generate`, {
        body,
        schema: technicalQuestionsGenerateResponseSchema,
        signal,
      });
    },
    /** Regenera una sola pregunta (`index`) sin repetir las demás de la lista. */
    regenerateTechnicalQuestion(
      orgId: string,
      body: TechnicalQuestionRegenerateRequest,
      signal?: AbortSignal,
    ): Promise<TechnicalQuestionRegenerateResponse> {
      return client.json(`${org(orgId)}/jobs/technical-questions/regenerate`, {
        body,
        schema: technicalQuestionRegenerateResponseSchema,
        signal,
      });
    },
    /** Ronda conductual: la IA propone de 1 a 3 preguntas técnicas cortas (solo texto). */
    generateBehavioralQuestions(
      orgId: string,
      body: BehavioralQuestionsGenerateRequest,
      signal?: AbortSignal,
    ): Promise<BehavioralQuestionsGenerateResponse> {
      return client.json(`${org(orgId)}/jobs/behavioral-technical-questions/generate`, {
        body,
        schema: behavioralQuestionsGenerateResponseSchema,
        signal,
      });
    },
    /** Regenera una sola pregunta corta (`index`) sin repetir las demás. */
    regenerateBehavioralQuestion(
      orgId: string,
      body: BehavioralQuestionRegenerateRequest,
      signal?: AbortSignal,
    ): Promise<BehavioralQuestionRegenerateResponse> {
      return client.json(`${org(orgId)}/jobs/behavioral-technical-questions/regenerate`, {
        body,
        schema: behavioralQuestionRegenerateResponseSchema,
        signal,
      });
    },
    /** Una página de vacantes (las más nuevas primero). */
    listJobs(orgId: string, signal?: AbortSignal, params: JobListParams = {}): Promise<Page<Job>> {
      const qs = toQuery({
        status: params.status,
        q: params.q,
        cursor: params.cursor,
        limit: params.limit,
      });
      return client.json(`${org(orgId)}/jobs${qs}`, { schema: jobListSchema, signal });
    },
    /** Todas las vacantes (acotado) para selectores y filtros; `status` filtra en la API. */
    listAllJobs(
      orgId: string,
      signal?: AbortSignal,
      params: Pick<JobListParams, 'status'> = {},
    ): Promise<Job[]> {
      return collectPages((page) => api.listJobs(orgId, signal, { ...params, ...page }));
    },
    jobSummary(orgId: string, signal?: AbortSignal): Promise<JobSummary> {
      return client.json(`${org(orgId)}/jobs/summary`, { schema: jobSummarySchema, signal });
    },
    createJob(orgId: string, body: JobInput): Promise<Job> {
      return client.json(`${org(orgId)}/jobs`, { body, schema: jobSchema });
    },
    getJob(orgId: string, jobId: string, signal?: AbortSignal): Promise<Job> {
      return client.json(`${org(orgId)}/jobs/${seg(jobId)}`, { schema: jobSchema, signal });
    },
    updateJob(orgId: string, jobId: string, body: JobPatch): Promise<Job> {
      return client.json(`${org(orgId)}/jobs/${seg(jobId)}`, {
        method: 'PATCH',
        body,
        schema: jobSchema,
      });
    },

    /**
     * Una página de candidatos. Por defecto sin archivados; `includeArchived` los suma. Con `q`
     * va por POST .../search: el nombre o correo buscado no viaja en la URL (ni queda en los
     * registros de peticiones).
     */
    listCandidates(
      orgId: string,
      signal?: AbortSignal,
      params: CandidateListParams = {},
    ): Promise<Page<CandidateListItem>> {
      const q = params.q?.trim();
      if (q) {
        return client.json(`${org(orgId)}/candidates/search`, {
          method: 'POST',
          body: {
            q,
            includeArchived: params.includeArchived === true,
            ...(params.cursor === undefined ? {} : { cursor: params.cursor }),
            ...(params.limit === undefined ? {} : { limit: params.limit }),
          },
          schema: candidateListSchema,
          signal,
        });
      }
      const qs = toQuery({
        includeArchived: params.includeArchived === true ? 'true' : undefined,
        cursor: params.cursor,
        limit: params.limit,
      });
      return client.json(`${org(orgId)}/candidates${qs}`, { schema: candidateListSchema, signal });
    },
    /** Todos los candidatos activos (acotado) para el selector de invitar. */
    listAllCandidates(orgId: string, signal?: AbortSignal): Promise<CandidateListItem[]> {
      return collectPages((page) => api.listCandidates(orgId, signal, page));
    },
    candidateSummary(orgId: string, signal?: AbortSignal): Promise<CandidateSummary> {
      return client.json(`${org(orgId)}/candidates/summary`, {
        schema: candidateSummarySchema,
        signal,
      });
    },
    archiveCandidate(orgId: string, candidateId: string): Promise<Candidate> {
      return client.json(`${org(orgId)}/candidates/${seg(candidateId)}/archive`, {
        method: 'POST',
        schema: candidateSchema,
      });
    },
    restoreCandidate(orgId: string, candidateId: string): Promise<Candidate> {
      return client.json(`${org(orgId)}/candidates/${seg(candidateId)}/restore`, {
        method: 'POST',
        schema: candidateSchema,
      });
    },
    /** multipart: name, email y el archivo `cv` (PDF). */
    createCandidate(orgId: string, input: CandidateInput, cv?: Blob, fileName?: string) {
      const form = new FormData();
      form.set('name', input.name);
      form.set('email', input.email);
      if (cv) form.set('cv', cv, fileName ?? 'cv.pdf');
      return client.json(`${org(orgId)}/candidates`, { body: form, schema: candidateSchema });
    },
    getCandidate(orgId: string, candidateId: string, signal?: AbortSignal): Promise<Candidate> {
      return client.json(`${org(orgId)}/candidates/${seg(candidateId)}`, {
        schema: candidateSchema,
        signal,
      });
    },
    /** Gasto de IA de la empresa (solo OWNER). La query viene de `spendApiQuery`. */
    getAiSpend(orgId: string, query: string, signal?: AbortSignal): Promise<PlatformAiSpend> {
      return client.json(`${org(orgId)}/ai-spend${query}`, {
        schema: platformAiSpendSchema,
        signal,
      });
    },
    getCandidateCv(orgId: string, candidateId: string): Promise<SignedUrl> {
      return client.json(`${org(orgId)}/candidates/${seg(candidateId)}/cv`, {
        schema: signedUrlSchema,
      });
    },

    /** Una página de entrevistas con filtros combinables (carril, decisión, candidato, vacante). */
    listInterviews(
      orgId: string,
      signal?: AbortSignal,
      params: InterviewListParams = {},
    ): Promise<Page<Interview>> {
      const qs = toQuery({
        lane: params.lane,
        decision: params.decision,
        candidateId: params.candidateId,
        jobId: params.jobId,
        cursor: params.cursor,
        limit: params.limit,
      });
      return client.json(`${org(orgId)}/interviews${qs}`, { schema: interviewListSchema, signal });
    },
    /** Conteos por estado y decisión (carriles, filtros y panel). */
    interviewSummary(orgId: string, signal?: AbortSignal): Promise<InterviewSummary> {
      return client.json(`${org(orgId)}/interviews/summary`, {
        schema: interviewSummarySchema,
        signal,
      });
    },
    getInterview(
      orgId: string,
      interviewId: string,
      signal?: AbortSignal,
    ): Promise<InterviewDetail> {
      return client.json(`${org(orgId)}/interviews/${seg(interviewId)}`, {
        schema: interviewDetailSchema,
        signal,
      });
    },
    createInterview(orgId: string, body: InterviewInput): Promise<Interview> {
      return client.json(`${org(orgId)}/interviews`, { body, schema: interviewSchema });
    },
    cancelInterview(orgId: string, interviewId: string): Promise<Interview> {
      return client.json(`${org(orgId)}/interviews/${seg(interviewId)}/cancel`, {
        method: 'POST',
        schema: interviewSchema,
      });
    },
    /** Descartar (REJECTED), deshacer (PENDING) u otra decisión de contratación. */
    decideInterview(
      orgId: string,
      interviewId: string,
      body: InterviewDecisionInput,
    ): Promise<Interview> {
      return client.json(`${org(orgId)}/interviews/${seg(interviewId)}/decision`, {
        body,
        schema: interviewSchema,
      });
    },
    resendInterview(orgId: string, interviewId: string): Promise<Interview> {
      return client.json(`${org(orgId)}/interviews/${seg(interviewId)}/resend`, {
        method: 'POST',
        schema: interviewSchema,
      });
    },
  };
  return api;
}

export type HiringApi = ReturnType<typeof createHiringApi>;
export const hiringApi = createHiringApi();
