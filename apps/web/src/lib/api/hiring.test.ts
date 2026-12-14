import {
  EMPTY_JOB_POSTING,
  jobInputSchema,
  type Candidate,
  type Interview,
  type Job,
} from '@hiremind/shared';
import { describe, expect, it, vi } from 'vitest';
import { createCandidateApi } from './candidate';
import { createApiClient } from './client';
import { ApiError } from './errors';
import { createHiringApi } from './hiring';

const ORG = '5e1d7a3c-9b8f-4f5e-8d2c-1a2b3c4d5e6f';
const JOB = '0b6f3a52-6c0e-4c55-9a0e-6f0f0a2b5d11';
const PERSONA = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const CAND = '9b2c1f00-1d2e-4c3b-8a4f-5e6d7c8b9a01';
const now = '2026-12-03T10:00:00.000Z';

const job: Job = {
  id: JOB,
  title: 'Backend engineer',
  description: 'Build and run our NestJS APIs with Postgres.',
  level: 'MID',
  stack: ['NestJS', 'Postgres'],
  language: 'es',
  category: 'ENGINEERING',
  template: 'API',
  challengeMinutes: 60,
  aiAllowed: false,
  weights: { behavioral: 20, tests: 30, review: 25, defense: 25 },
  behavioralPersonaId: PERSONA,
  defensePersonaId: PERSONA,
  status: 'DRAFT',
  published: false,
  technicalQuestions: 2,
  behavioralTechnicalQuestions: [],
  evaluationMode: 'CHALLENGE',
  technicalInterviewQuestions: [],
  technicalInterviewWeights: { behavioral: 30, technical: 70 },
  evaluationLocked: false,
  ...EMPTY_JOB_POSTING,
  responsibilities: [],
  requirements: [],
  benefits: [],
  createdAt: now,
  updatedAt: now,
};

const candidate: Candidate = {
  id: CAND,
  name: 'Ada',
  email: 'ada@example.com',
  hasCv: true,
  profileStatus: 'PENDING',
  profile: null,
  links: [],
  archivedAt: null,
  createdAt: now,
};

const interview: Interview = {
  id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  jobId: JOB,
  candidateId: CAND,
  jobTitle: job.title,
  candidateName: candidate.name,
  status: 'INVITED',
  linkExpiresAt: now,
  consentedAt: null,
  decision: 'PENDING',
  decisionReason: null,
  decidedAt: null,
  createdAt: now,
  devOnlyMagicLink: 'http://localhost:3000/i/abc',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setup(...responses: Response[]) {
  const queue = [...responses];
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => {
    const next = queue.shift();
    if (!next) throw new Error('unexpected fetch');
    return Promise.resolve(next);
  });
  const client = createApiClient({ fetch });
  return { fetch, hiring: createHiringApi(client), candidate: createCandidateApi(client) };
}

const call = (fetch: ReturnType<typeof setup>['fetch'], index = 0) => {
  const entry = fetch.mock.calls[index];
  if (!entry) throw new Error('no call');
  return { url: entry[0], init: entry[1] };
};

describe('hiring API', () => {
  it('lists a page of jobs under the org path with the cursor and filters', async () => {
    const { fetch, hiring } = setup(
      json(200, { items: [job], nextCursor: 'abc_-1' }),
      json(200, { items: [job] }),
    );
    await expect(hiring.listJobs(ORG)).resolves.toEqual({ items: [job], nextCursor: 'abc_-1' });
    expect(call(fetch).url).toBe(`/api/v1/orgs/${ORG}/jobs`);
    expect(call(fetch).init.method).toBe('GET');
    // Una API anterior sin nextCursor se toma como última página.
    await expect(
      hiring.listJobs(ORG, undefined, { status: 'OPEN', cursor: 'abc_-1', limit: 10 }),
    ).resolves.toEqual({ items: [job], nextCursor: null });
    expect(call(fetch, 1).url).toBe(`/api/v1/orgs/${ORG}/jobs?status=OPEN&cursor=abc_-1&limit=10`);
  });

  it('collects every page for selectors, bounded', async () => {
    const pages = Array.from({ length: 12 }, (_, i) =>
      json(200, {
        items: [{ ...job, id: `${JOB.slice(0, -2)}${String(i).padStart(2, '0')}` }],
        nextCursor: `c${String(i)}`,
      }),
    );
    const { fetch, hiring } = setup(...pages);
    const all = await hiring.listAllJobs(ORG, undefined, { status: 'OPEN' });
    // Tope de 10 páginas de 100: nunca un bucle sin fin aunque la API siga dando cursores.
    expect(all).toHaveLength(10);
    expect(fetch).toHaveBeenCalledTimes(10);
    expect(call(fetch, 0).url).toBe(`/api/v1/orgs/${ORG}/jobs?status=OPEN&limit=100`);
    expect(call(fetch, 1).url).toBe(`/api/v1/orgs/${ORG}/jobs?status=OPEN&cursor=c0&limit=100`);
  });

  it('creates and patches jobs with JSON bodies', async () => {
    const { fetch, hiring } = setup(json(201, job), json(200, { ...job, status: 'OPEN' }));
    // Mismo cuerpo que arma el asistente: validado con el esquema estricto del contrato.
    const input = jobInputSchema.parse({
      title: job.title,
      description: job.description,
      level: job.level,
      stack: job.stack,
      language: job.language,
      template: job.template,
      challengeMinutes: job.challengeMinutes,
      aiAllowed: job.aiAllowed,
      weights: job.weights,
      behavioralPersonaId: PERSONA,
      defensePersonaId: PERSONA,
    });
    await hiring.createJob(ORG, input);
    const updated = await hiring.updateJob(ORG, JOB, { status: 'OPEN' });

    expect(updated.status).toBe('OPEN');
    expect(call(fetch, 0).init.method).toBe('POST');
    expect(call(fetch, 1).url).toBe(`/api/v1/orgs/${ORG}/jobs/${JOB}`);
    expect(call(fetch, 1).init.method).toBe('PATCH');
    expect(call(fetch, 1).init.body).toBe(JSON.stringify({ status: 'OPEN' }));
  });

  it('maps a 429 quota_exceeded from the AI draft endpoint', async () => {
    const { hiring } = setup(json(429, { error: 'quota_exceeded', message: 'AI budget reached' }));
    const error = await hiring
      .draftJob(ORG, { brief: 'Senior backend dev', language: 'es' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'quota_exceeded', status: 429 });
  });

  it('lists candidates without archived by default and with them on request', async () => {
    const archived = { ...candidate, archivedAt: now };
    const { fetch, hiring } = setup(
      json(200, { items: [candidate], nextCursor: null }),
      json(200, { items: [candidate, archived], nextCursor: null }),
    );
    const first = await hiring.listCandidates(ORG);
    expect(first.items).toEqual([{ ...candidate, latestDecision: null }]);
    const all = await hiring.listCandidates(ORG, undefined, {
      includeArchived: true,
      q: ' ana ',
    });
    expect(all.items).toHaveLength(2);
    expect(call(fetch, 0).url).toBe(`/api/v1/orgs/${ORG}/candidates`);
    // La búsqueda va en el cuerpo de un POST: el texto no aparece en la URL.
    expect(call(fetch, 1).url).toBe(`/api/v1/orgs/${ORG}/candidates/search`);
    expect(call(fetch, 1).init.method).toBe('POST');
    expect(JSON.parse(String(call(fetch, 1).init.body))).toEqual({
      q: 'ana',
      includeArchived: true,
    });
  });

  it('archives and restores a candidate with POST', async () => {
    const { fetch, hiring } = setup(
      json(200, { ...candidate, archivedAt: now }),
      json(200, candidate),
    );
    expect((await hiring.archiveCandidate(ORG, CAND)).archivedAt).toBe(now);
    expect((await hiring.restoreCandidate(ORG, CAND)).archivedAt).toBeNull();
    expect(call(fetch, 0).url).toBe(`/api/v1/orgs/${ORG}/candidates/${CAND}/archive`);
    expect(call(fetch, 0).init.method).toBe('POST');
    expect(call(fetch, 1).url).toBe(`/api/v1/orgs/${ORG}/candidates/${CAND}/restore`);
  });

  it('posts a hiring decision and maps 409 candidate_archived on invite', async () => {
    const rejected = {
      ...interview,
      status: 'CANCELLED',
      decision: 'REJECTED',
      decisionReason: 'nota',
      decidedAt: now,
    };
    const { fetch, hiring } = setup(
      json(200, rejected),
      json(409, { error: 'candidate_archived', message: 'archived' }),
    );
    const body = { decision: 'REJECTED', reason: 'nota', notifyCandidate: true } as const;
    await expect(hiring.decideInterview(ORG, interview.id, body)).resolves.toMatchObject({
      decision: 'REJECTED',
    });
    expect(call(fetch, 0).url).toBe(`/api/v1/orgs/${ORG}/interviews/${interview.id}/decision`);
    expect(call(fetch, 0).init.method).toBe('POST');
    expect(call(fetch, 0).init.body).toBe(JSON.stringify(body));

    await expect(
      hiring.createInterview(ORG, { jobId: JOB, candidateId: CAND }),
    ).rejects.toMatchObject({ code: 'candidate_archived', status: 409 });
  });

  it('falls back to rate_limited for an unknown error code on 429', async () => {
    const { hiring } = setup(json(429, { error: 'something_else', message: 'x' }));
    await expect(
      hiring.draftJob(ORG, { brief: 'Senior backend dev', language: 'es' }),
    ).rejects.toMatchObject({
      code: 'rate_limited',
    });
  });

  it('uploads a candidate as multipart without forcing a JSON content type', async () => {
    const { fetch, hiring } = setup(json(201, candidate));
    const cv = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    await expect(
      hiring.createCandidate(ORG, { name: 'Ada', email: 'ada@example.com' }, cv, 'ada.pdf'),
    ).resolves.toEqual(candidate);

    const { url, init } = call(fetch);
    expect(url).toBe(`/api/v1/orgs/${ORG}/candidates`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.headers).not.toHaveProperty('Content-Type');
    const form = init.body as FormData;
    expect(form.get('name')).toBe('Ada');
    expect(form.get('email')).toBe('ada@example.com');
    expect((form.get('cv') as File).name).toBe('ada.pdf');
  });

  it('validates the signed CV URL response', async () => {
    const { hiring } = setup(json(200, { url: 'not a url', expiresAt: now }));
    await expect(hiring.getCandidateCv(ORG, CAND)).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('gets one interview by id and validates the detail', async () => {
    const detail = {
      ...interview,
      devOnlyMagicLink: undefined,
      updatedAt: now,
      candidate: { id: CAND, name: 'Ada', email: 'ada@example.com', profileStatus: 'READY' },
      job: { id: JOB, title: job.title, level: 'MID', language: 'es', status: 'OPEN' },
      rounds: [
        {
          type: 'BEHAVIORAL',
          status: 'IN_PROGRESS',
          startedAt: now,
          endedAt: null,
          durationMs: 1000,
          score: null,
        },
      ],
    };
    const { fetch, hiring } = setup(json(200, detail));
    const got = await hiring.getInterview(ORG, interview.id);
    expect(call(fetch).url).toBe(`/api/v1/orgs/${ORG}/interviews/${interview.id}`);
    expect(call(fetch).init.method).toBe('GET');
    expect(got.job.title).toBe(job.title);
    expect(got.rounds[0]?.status).toBe('IN_PROGRESS');
  });

  it('posts cancel and resend to their action routes', async () => {
    const { fetch, hiring } = setup(
      json(200, { ...interview, status: 'CANCELLED' }),
      json(200, interview),
    );
    await hiring.cancelInterview(ORG, interview.id);
    const resent = await hiring.resendInterview(ORG, interview.id);
    expect(call(fetch, 0).url).toBe(`/api/v1/orgs/${ORG}/interviews/${interview.id}/cancel`);
    expect(call(fetch, 0).init.method).toBe('POST');
    expect(call(fetch, 1).url).toBe(`/api/v1/orgs/${ORG}/interviews/${interview.id}/resend`);
    expect(resent.devOnlyMagicLink).toBe('http://localhost:3000/i/abc');
  });

  it('encodes ids so they cannot escape the org path', async () => {
    const { fetch, hiring } = setup(json(404, { error: 'not_found', message: 'nope' }));
    await hiring.getJob(ORG, '../../auth/me').catch(() => undefined);
    expect(call(fetch).url).toBe(`/api/v1/orgs/${ORG}/jobs/..%2F..%2Fauth%2Fme`);
  });
});

describe('candidate API', () => {
  const candidateInterview = {
    interviewId: interview.id,
    status: 'INVITED',
    candidateName: 'Ada',
    organizationName: 'Acme',
    jobTitle: 'Backend engineer',
    language: 'es',
    challengeMinutes: 60,
    behavioralPersona: { name: 'Lucía', avatarUrl: null },
    consentRequired: true,
    linkExpiresAt: now,
  };

  it('exchanges the token in the body (never the URL) and does not try to refresh on 401', async () => {
    const { fetch, candidate: api } = setup(
      json(401, { error: 'unauthorized', message: 'expired' }),
    );
    const token = 't'.repeat(43);
    await expect(api.exchange(token)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(call(fetch).url).toBe('/api/v1/candidate/sessions');
    expect(call(fetch).init.body).toBe(JSON.stringify({ token }));
  });

  it('sends the consent version and parses the updated interview', async () => {
    const { fetch, candidate: api } = setup(
      json(200, { ...candidateInterview, status: 'CONSENTED', consentRequired: false }),
    );
    const result = await api.consent({ accepted: true, consentVersion: '2026-12-v1' });
    expect(result.status).toBe('CONSENTED');
    expect(call(fetch).url).toBe('/api/v1/candidate/consent');
    expect(call(fetch).init.body).toBe(
      JSON.stringify({ accepted: true, consentVersion: '2026-12-v1' }),
    );
  });
});
