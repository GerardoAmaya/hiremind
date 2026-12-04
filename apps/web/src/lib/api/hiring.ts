import {
  candidateListSchema,
  candidateSchema,
  interviewDetailSchema,
  interviewListSchema,
  interviewSchema,
  jobDraftSchema,
  jobListSchema,
  jobSchema,
  personaListSchema,
  signedUrlSchema,
  technicalQuestionRegenerateResponseSchema,
  technicalQuestionsGenerateResponseSchema,
  type Candidate,
  type CandidateInput,
  type Interview,
  type InterviewDecisionInput,
  type InterviewDetail,
  type InterviewInput,
  type Job,
  type JobDraft,
  type JobDraftRequest,
  type JobInput,
  type JobPatch,
  type Persona,
  type SignedUrl,
  type TechnicalQuestionRegenerateRequest,
  type TechnicalQuestionRegenerateResponse,
  type TechnicalQuestionsGenerateRequest,
  type TechnicalQuestionsGenerateResponse,
} from '@hiremind/shared';
import { apiClient, type ApiClient } from './client';

const seg = encodeURIComponent;

/** Endpoints de empresa del contrato F2 (vacantes, personas, candidatos, entrevistas). */
export function createHiringApi(client: ApiClient = apiClient) {
  const org = (orgId: string) => `/orgs/${seg(orgId)}`;
  return {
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
    /** Modo TECHNICAL_INTERVIEW: la IA propone 5-8 preguntas con sus puntos esperados. */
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
    async listJobs(orgId: string, signal?: AbortSignal): Promise<Job[]> {
      const list = await client.json(`${org(orgId)}/jobs`, { schema: jobListSchema, signal });
      return list.items;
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

    /** Por defecto sin archivados; `includeArchived` los suma. */
    async listCandidates(
      orgId: string,
      signal?: AbortSignal,
      options: { includeArchived?: boolean } = {},
    ): Promise<Candidate[]> {
      const query = options.includeArchived ? '?includeArchived=true' : '';
      const list = await client.json(`${org(orgId)}/candidates${query}`, {
        schema: candidateListSchema,
        signal,
      });
      return list.items;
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
    createCandidate(orgId: string, input: CandidateInput, cv: Blob, fileName: string) {
      const form = new FormData();
      form.set('name', input.name);
      form.set('email', input.email);
      form.set('cv', cv, fileName);
      return client.json(`${org(orgId)}/candidates`, { body: form, schema: candidateSchema });
    },
    getCandidate(orgId: string, candidateId: string, signal?: AbortSignal): Promise<Candidate> {
      return client.json(`${org(orgId)}/candidates/${seg(candidateId)}`, {
        schema: candidateSchema,
        signal,
      });
    },
    getCandidateCv(orgId: string, candidateId: string): Promise<SignedUrl> {
      return client.json(`${org(orgId)}/candidates/${seg(candidateId)}/cv`, {
        schema: signedUrlSchema,
      });
    },

    async listInterviews(orgId: string, signal?: AbortSignal): Promise<Interview[]> {
      const list = await client.json(`${org(orgId)}/interviews`, {
        schema: interviewListSchema,
        signal,
      });
      return list.items;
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
}

export type HiringApi = ReturnType<typeof createHiringApi>;
export const hiringApi = createHiringApi();
