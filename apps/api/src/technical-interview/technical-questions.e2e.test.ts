import { randomUUID } from 'node:crypto';
import {
  type HiringErrorResponse as ErrorResponse,
  type Job,
  type JobInput,
  type TechnicalQuestionsOutput,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryRateLimiter } from '../common/rate-limit/rate-limiter.js';
import { sampleEvaluation } from '../test/behavioral-fixtures.js';
import { createJob, jobInput } from '../test/hiring-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

/**
 * Modo TECHNICAL_INTERVIEW · Vacantes y asistente de preguntas: contrato de la vacante (validación
 * 400/422, CHECK en la base, CHALLENGE intacto) y generación/regeneración con IA (AiCall con la
 * versión del prompt, cuota 429, fallos controlados 503, lista blanca, rate limit y anti-BOLA).
 * Nunca llama a una IA real (FakeAi).
 */

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body as T;
}

const SECRET_POINT = 'Menciona cursores e índices compuestos para la paginación';

const QUESTIONS = [
  { text: '¿Cómo diseñarías la paginación de un endpoint con millones de filas?' },
  { text: '¿Cómo aislarías los datos de cada empresa en una base compartida?' },
  { text: '¿Qué estrategia de reintentos usarías al llamar a un proveedor externo?' },
  { text: '¿Cómo detectarías y corregirías una consulta lenta en producción?' },
  { text: '¿Cómo versionarías una API pública sin romper a los clientes?' },
  { text: '¿Qué pruebas escribirías primero en un servicio nuevo y por qué?' },
].map((q, i) => ({ ...q, expectedPoints: i === 0 ? SECRET_POINT : null }));

const TECHNICAL_JOB: Partial<JobInput> = {
  evaluationMode: 'TECHNICAL_INTERVIEW',
  technicalInterviewQuestions: QUESTIONS,
  technicalQuestions: 2,
};

const CONTEXT = {
  title: 'Backend Engineer',
  description: 'Build and maintain REST APIs with NestJS and PostgreSQL for our platform.',
  level: 'MID',
  stack: ['TypeScript', 'NestJS', 'PostgreSQL'],
  category: 'ENGINEERING',
  language: 'es',
} as const;

function aiQuestions(n: number, prefix = 'Pregunta generada'): TechnicalQuestionsOutput {
  return {
    questions: Array.from({ length: n }, (_, i) => ({
      text: `${prefix} número ${String(i + 1)} sobre NestJS y PostgreSQL?`,
      expectedPoints: `Puntos esperados de la pregunta ${String(i + 1)}.`,
    })),
  };
}

async function inviteRecruiter(t: TestApp, owner: HttpClient, orgId: string): Promise<HttpClient> {
  const inv = await owner.post(`/v1/orgs/${orgId}/invitations`, {
    email: `recruiter-${randomUUID()}@example.test`,
    role: 'RECRUITER',
  });
  const { devOnlyToken } = (await inv.json()) as { devOnlyToken: string };
  const recruiter = new HttpClient(t.baseUrl);
  await recruiter.post('/v1/invitations/accept', {
    token: devOnlyToken,
    name: 'Recruiter',
    password: STRONG_PASSWORD,
  });
  return recruiter;
}

describe('technical interview mode: jobs and question assistant (e2e, FakeAi)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp({ env: { AI_DAILY_CALLS_PER_ORG: 50 } });
    owner = await registerOrg(t.baseUrl, 'Technical Org');
    orgId = owner.session.organization.id;
  });

  beforeEach(() => {
    t.ai.reset();
    t.ai.respond('behavioral_eval', () => sampleEvaluation({}));
  });

  afterAll(async () => {
    await t.close();
  });

  describe('job contract', () => {
    it('CHALLENGE stays the default and keeps its behavior', async () => {
      const job = await createJob(owner.client, orgId);
      expect(job).toMatchObject({
        evaluationMode: 'CHALLENGE',
        technicalInterviewQuestions: [],
        technicalInterviewWeights: { behavioral: 30, technical: 70 },
        evaluationLocked: false,
      });
      expect(job.technicalQuestions).toBeGreaterThan(0);
    });

    it('TECHNICAL_INTERVIEW stores the questions and forces the behavioral technical questions to 0', async () => {
      const job = await createJob(owner.client, orgId, TECHNICAL_JOB);
      expect(job.evaluationMode).toBe('TECHNICAL_INTERVIEW');
      expect(job.technicalQuestions).toBe(0);
      expect(job.technicalInterviewQuestions).toEqual(QUESTIONS);
      const fetched = await json<Job>(await owner.client.get(`/v1/orgs/${orgId}/jobs/${job.id}`));
      expect(fetched.technicalInterviewQuestions[0]?.expectedPoints).toBe(SECRET_POINT);
    });

    it('validates the questions: 422 for the count, 400 for malformed items or weights', async () => {
      const post = (overrides: Record<string, unknown>) =>
        owner.client.post(`/v1/orgs/${orgId}/jobs`, { ...jobInput(TECHNICAL_JOB), ...overrides });
      // El mínimo es 3: con 2 falla y con 3 se acepta.
      const two = await post({ technicalInterviewQuestions: QUESTIONS.slice(0, 2) });
      expect(two.status).toBe(422);
      expect(((await two.json()) as ErrorResponse).error).toBe('validation_failed');
      expect((await post({ technicalInterviewQuestions: QUESTIONS.slice(0, 3) })).status).toBe(201);
      expect((await post({ technicalInterviewQuestions: [] })).status).toBe(422);
      const nine = [...QUESTIONS, ...QUESTIONS.slice(0, 3)];
      expect((await post({ technicalInterviewQuestions: nine })).status).toBe(400);
      expect((await post({ technicalInterviewQuestions: [{ text: 'corta' }] })).status).toBe(400);
      expect(
        (
          await post({
            technicalInterviewQuestions: QUESTIONS.map((q) => ({ ...q, extra: true })),
          })
        ).status,
      ).toBe(400);
      expect(
        (await post({ technicalInterviewWeights: { behavioral: 50, technical: 60 } })).status,
      ).toBe(400);
      expect(
        (
          await post({
            technicalInterviewQuestions: QUESTIONS.map((q) => ({
              ...q,
              expectedPoints: 'x'.repeat(601),
            })),
          })
        ).status,
      ).toBe(400);
    });

    it('PATCH switches the mode only with 5 to 8 questions', async () => {
      const job = await createJob(owner.client, orgId);
      const url = `/v1/orgs/${orgId}/jobs/${job.id}`;
      expect(
        (await owner.client.patch(url, { evaluationMode: 'TECHNICAL_INTERVIEW' })).status,
      ).toBe(422);
      const switched = await json<Job>(
        await owner.client.patch(url, {
          evaluationMode: 'TECHNICAL_INTERVIEW',
          technicalInterviewQuestions: QUESTIONS.slice(0, 5),
        }),
      );
      expect(switched).toMatchObject({
        evaluationMode: 'TECHNICAL_INTERVIEW',
        technicalQuestions: 0,
      });
      // Quitar preguntas por debajo del mínimo es 422; volver a CHALLENGE sí se puede.
      expect(
        (await owner.client.patch(url, { technicalInterviewQuestions: QUESTIONS.slice(0, 2) }))
          .status,
      ).toBe(422);
      const back = await json<Job>(await owner.client.patch(url, { evaluationMode: 'CHALLENGE' }));
      expect(back.evaluationMode).toBe('CHALLENGE');
    });

    it('the database rejects a technical job without valid questions (CHECK)', async () => {
      const job = await createJob(owner.client, orgId);
      await expect(
        sql(`UPDATE "Job" SET "evaluationMode" = 'TECHNICAL_INTERVIEW' WHERE id = $1`, [job.id]),
      ).rejects.toThrow(/Job_technicalInterview/);
    });
  });

  describe('question assistant (AI)', () => {
    const generateUrl = () => `/v1/orgs/${orgId}/jobs/technical-questions/generate`;
    const regenerateUrl = () => `/v1/orgs/${orgId}/jobs/technical-questions/regenerate`;

    it('generates the requested count, records the AiCall with the prompt version', async () => {
      t.ai.respond('technical_questions', () => aiQuestions(8));
      const body = await json<{ questions: unknown[]; promptRef: string }>(
        await owner.client.post(generateUrl(), { job: CONTEXT, count: 7 }),
      );
      expect(body.questions).toHaveLength(7);
      expect(body.promptRef).toBe('technical-questions@1');
      expect(t.ai.calls).toEqual([{ task: 'technical_questions', organizationId: orgId }]);
      const rows = await sql<{ promptRef: string; correlationId: string | null }>(
        `SELECT "promptRef", "correlationId" FROM "AiCall" WHERE "organizationId" = $1 AND task = 'technical_questions'`,
        [orgId],
      );
      expect(rows).toContainEqual({
        promptRef: 'technical-questions@1',
        correlationId: `technical-questions:${orgId}`,
      });
    });

    it('defaults to 6 questions and fails in a controlled way with too few', async () => {
      t.ai.queue('technical_questions', () => aiQuestions(6));
      const ok = await json<{ questions: unknown[] }>(
        await owner.client.post(generateUrl(), { job: CONTEXT }),
      );
      expect(ok.questions).toHaveLength(6);
      t.ai.queue('technical_questions', () => aiQuestions(3));
      const few = await owner.client.post(generateUrl(), { job: CONTEXT, count: 6 });
      expect(few.status).toBe(503);
      expect(((await few.json()) as ErrorResponse).error).toBe('ai_unavailable');
      // Duplicadas no cuentan.
      t.ai.queue('technical_questions', () => ({
        questions: Array.from({ length: 6 }, () => aiQuestions(1).questions[0]),
      }));
      expect((await owner.client.post(generateUrl(), { job: CONTEXT })).status).toBe(503);
    });

    it('regenerates one question without repeating the others', async () => {
      const current = aiQuestions(6, 'Actual');
      t.ai.respond('technical_questions', (request) => {
        // El prompt lleva las que se quedan como datos y la que se reemplaza.
        expect(request.user).toContain(current.questions[1]?.text);
        // La IA repite una que ya está (se descarta) y propone una nueva.
        return {
          questions: [...current.questions.slice(1, 2), ...aiQuestions(1, 'Nueva').questions],
        };
      });
      const body = await json<{ question: { text: string }; promptRef: string }>(
        await owner.client.post(regenerateUrl(), {
          job: CONTEXT,
          questions: current.questions,
          index: 2,
        }),
      );
      expect(body.question.text).toContain('Nueva');
      expect(body.promptRef).toBe('technical-questions@1');
    });

    it('validates the body in a whitelist (400) and never calls the AI', async () => {
      const bad = [
        { job: CONTEXT, count: 2 },
        { job: CONTEXT, count: 9 },
        { job: { ...CONTEXT, url: 'http://evil.test' } },
        { job: CONTEXT, extra: 1 },
        { job: { ...CONTEXT, category: 'MARKETING' } },
      ];
      for (const body of bad) {
        expect((await owner.client.post(generateUrl(), body)).status).toBe(400);
      }
      expect(
        (await owner.client.post(regenerateUrl(), { job: CONTEXT, questions: QUESTIONS, index: 6 }))
          .status,
      ).toBe(400);
      expect(t.ai.calls).toEqual([]);
    });

    it('anti-BOLA: another org gets 403, anonymous 401, a RECRUITER can use it', async () => {
      t.ai.respond('technical_questions', () => aiQuestions(6));
      const other = await registerOrg(t.baseUrl, 'Intruder Technical Org');
      expect((await other.client.post(generateUrl(), { job: CONTEXT })).status).toBe(403);
      expect(
        (await other.client.post(regenerateUrl(), { job: CONTEXT, questions: QUESTIONS, index: 0 }))
          .status,
      ).toBe(403);
      expect((await new HttpClient(t.baseUrl).post(generateUrl(), { job: CONTEXT })).status).toBe(
        401,
      );
      const recruiter = await inviteRecruiter(t, owner.client, orgId);
      expect((await recruiter.post(generateUrl(), { job: CONTEXT })).status).toBe(200);
      // Las llamadas de la otra empresa nunca llegaron a la IA.
      expect(t.ai.calls.every((c) => c.organizationId === orgId)).toBe(true);
    });
  });
});

describe('technical questions quota and rate limit (e2e)', () => {
  it('answers 429 quota_exceeded when the daily AI quota is used up', async () => {
    const t = await createTestApp({ env: { AI_DAILY_CALLS_PER_ORG: 1 } });
    try {
      const { client, session } = await registerOrg(t.baseUrl, 'Quota technical org');
      t.ai.respond('technical_questions', () => aiQuestions(6));
      const url = `/v1/orgs/${session.organization.id}/jobs/technical-questions/generate`;
      expect((await client.post(url, { job: CONTEXT })).status).toBe(200);
      const res = await client.post(url, { job: CONTEXT });
      expect(res.status).toBe(429);
      expect(((await res.json()) as ErrorResponse).error).toBe('quota_exceeded');
      expect(t.ai.calls).toHaveLength(1);
    } finally {
      await t.close();
    }
  });

  it('limits generation per organization (30 per hour)', async () => {
    const t = await createTestApp({
      rateLimiter: new InMemoryRateLimiter(),
      env: { AI_DAILY_CALLS_PER_ORG: 100 },
    });
    try {
      const { client, session } = await registerOrg(t.baseUrl, 'Rate technical org');
      t.ai.respond('technical_questions', () => aiQuestions(6));
      const url = `/v1/orgs/${session.organization.id}/jobs/technical-questions/generate`;
      const statuses: number[] = [];
      for (let i = 0; i < 32; i += 1)
        statuses.push((await client.post(url, { job: CONTEXT })).status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(30);
      expect(statuses.slice(-2)).toEqual([429, 429]);
    } finally {
      await t.close();
    }
  });
});
