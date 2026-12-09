import { type HiringErrorResponse as ErrorResponse, type Job } from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  sampleEvaluation,
  redeemTicket,
  requestTicket,
  setupCandidate,
} from '../test/behavioral-fixtures.js';
import { createJob, jobInput } from '../test/hiring-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

/**
 * Preguntas técnicas cortas de la ronda conductual escritas por el reclutador: contrato de la
 * vacante (validación, regla cantidad/lista, bloqueo), asistente de IA (cuota, lista blanca,
 * anti-BOLA) y el prompt que recibe el entrevistador. Nunca llama a una IA real (FakeAi).
 */

async function json<T>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body as T;
}

const WRITTEN = [
  'When would you NOT put a cache in front of your database?',
  'How do you decide that a refactor is worth the risk?',
];

const CONTEXT = {
  title: 'Backend Engineer',
  description: 'Build and maintain REST APIs with NestJS and PostgreSQL for our platform.',
  level: 'MID',
  stack: ['TypeScript', 'NestJS', 'PostgreSQL'],
  category: 'ENGINEERING',
  language: 'es',
} as const;

describe('behavioral round: recruiter-written technical questions (e2e, FakeAi)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOrg>>;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp({ env: { AI_DAILY_CALLS_PER_ORG: 50 } });
    owner = await registerOrg(t.baseUrl, 'Written Questions Org');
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
    it('defaults to an empty list and keeps the configured number', async () => {
      const job = await createJob(owner.client, orgId, { technicalQuestions: 1 });
      expect(job.behavioralTechnicalQuestions).toEqual([]);
      expect(job.technicalQuestions).toBe(1);
    });

    it('with written questions the effective number is the list length (technicalQuestions follows)', async () => {
      const job = await createJob(owner.client, orgId, {
        technicalQuestions: 3,
        behavioralTechnicalQuestions: WRITTEN,
      });
      expect(job.behavioralTechnicalQuestions).toEqual(WRITTEN);
      expect(job.technicalQuestions).toBe(2);
      // Una web anterior que solo manda el número no puede dejarlos en desacuerdo.
      const url = `/v1/orgs/${orgId}/jobs/${job.id}`;
      const patched = await json<Job>(await owner.client.patch(url, { technicalQuestions: 0 }));
      expect(patched.technicalQuestions).toBe(2);
      // Vaciar la lista devuelve el control al número.
      const cleared = await json<Job>(
        await owner.client.patch(url, { behavioralTechnicalQuestions: [], technicalQuestions: 1 }),
      );
      expect(cleared).toMatchObject({ behavioralTechnicalQuestions: [], technicalQuestions: 1 });
    });

    it('validates in a whitelist: max 3, length, single line, control characters', async () => {
      const post = (list: unknown) =>
        owner.client.post(`/v1/orgs/${orgId}/jobs`, {
          ...jobInput(),
          behavioralTechnicalQuestions: list,
        });
      const long = 'x'.repeat(301);
      for (const bad of [
        [...WRITTEN, ...WRITTEN],
        ['corta'],
        [long],
        [`${WRITTEN[0] ?? ''}\nsegunda linea`],
        [`${WRITTEN[0] ?? ''}\u0000`],
        [42],
        'no es una lista',
      ]) {
        const res = await post(bad);
        expect(res.status).toBe(400);
        expect(((await res.json()) as ErrorResponse).error).toBe('validation_failed');
      }
    });

    it('is forced empty with the TECHNICAL_INTERVIEW mode', async () => {
      const job = await createJob(owner.client, orgId, {
        evaluationMode: 'TECHNICAL_INTERVIEW',
        technicalInterviewQuestions: Array.from({ length: 5 }, (_, i) => ({
          text: `Pregunta técnica número ${String(i + 1)} para la entrevista?`,
        })) as never,
        behavioralTechnicalQuestions: WRITTEN,
      });
      expect(job.behavioralTechnicalQuestions).toEqual([]);
      expect(job.technicalQuestions).toBe(0);
    });

    it('does not leak across organizations', async () => {
      const job = await createJob(owner.client, orgId, { behavioralTechnicalQuestions: WRITTEN });
      const other = await registerOrg(t.baseUrl, 'Other Written Org');
      const res = await other.client.get(
        `/v1/orgs/${other.session.organization.id}/jobs/${job.id}`,
      );
      expect(res.status).toBe(404);
    });
  });

  describe('lock rule and interviewer prompt', () => {
    it('redeem delivers the written questions; once started the list is locked (409)', async () => {
      const fixture = await setupCandidate(t, owner.client, orgId, {
        job: { technicalQuestions: 3, behavioralTechnicalQuestions: WRITTEN },
      });
      const { ticket } = await requestTicket(fixture.candidate);
      const redeemed = await redeemTicket(t.baseUrl, ticket);
      expect(redeemed.promptRef).toBe('behavioral-interviewer@5');
      const prompt = redeemed.systemPrompt;
      expect(prompt).toContain('EXACTLY\n  2 short technical questions');
      expect(prompt).toContain('<written_technical_questions>');
      expect(prompt).toContain(`1. ${WRITTEN[0] ?? ''}`);
      expect(prompt).toContain(`2. ${WRITTEN[1] ?? ''}`);

      const jobId = await withPg(TEST_DB.migrationUrl, async (pg) => {
        const rows = await pg.query<{ jobId: string }>(
          `SELECT "jobId" FROM "Interview" WHERE id = $1`,
          [fixture.interviewId],
        );
        return rows.rows[0]?.jobId ?? '';
      });
      const url = `/v1/orgs/${orgId}/jobs/${jobId}`;
      expect((await owner.client.patch(url, { behavioralTechnicalQuestions: [] })).status).toBe(
        409,
      );
      expect(
        (await owner.client.patch(url, { behavioralTechnicalQuestions: [WRITTEN[1], WRITTEN[0]] }))
          .status,
      ).toBe(409);
      // Mismo contenido o editar otros campos no es un cambio de preguntas.
      expect(
        (await owner.client.patch(url, { behavioralTechnicalQuestions: WRITTEN })).status,
      ).toBe(200);
      expect((await owner.client.patch(url, { title: 'Backend Engineer II' })).status).toBe(200);
    });

    it('without written questions the prompt keeps inventing them from the CV', async () => {
      const fixture = await setupCandidate(t, owner.client, orgId, {
        job: { technicalQuestions: 1 },
      });
      const { ticket } = await requestTicket(fixture.candidate);
      const redeemed = await redeemTicket(t.baseUrl, ticket);
      expect(redeemed.systemPrompt).toContain('EXACTLY\n  1 short technical question');
      expect(redeemed.systemPrompt).not.toContain('<written_technical_questions>');
    });
  });

  describe('drafting assistant (AI)', () => {
    const generateUrl = () => `/v1/orgs/${orgId}/jobs/behavioral-technical-questions/generate`;
    const regenerateUrl = () => `/v1/orgs/${orgId}/jobs/behavioral-technical-questions/regenerate`;
    const output = (n: number) => ({
      questions: Array.from(
        { length: n },
        (_, i) => `Pregunta generada número ${String(i + 1)} sobre NestJS?`,
      ),
    });

    it('generates 1..3 questions and records the AiCall with the prompt version', async () => {
      t.ai.respond('behavioral_questions', () => output(3));
      const body = await json<{ questions: string[]; promptRef: string }>(
        await owner.client.post(generateUrl(), { job: CONTEXT, count: 2 }),
      );
      expect(body.questions).toHaveLength(2);
      expect(body.promptRef).toBe('behavioral-technical-questions@1');
      expect(t.ai.calls).toEqual([{ task: 'behavioral_questions', organizationId: orgId }]);
    });

    it('regenerates one question without repeating the others', async () => {
      t.ai.queue('behavioral_questions', () => ({ questions: [WRITTEN[1] ?? ''] }));
      t.ai.queue('behavioral_questions', () => output(1));
      const res = await owner.client.post(regenerateUrl(), {
        job: CONTEXT,
        questions: WRITTEN,
        index: 0,
      });
      expect(res.status).toBe(503);
      const ok = await json<{ question: string }>(
        await owner.client.post(regenerateUrl(), { job: CONTEXT, questions: WRITTEN, index: 0 }),
      );
      expect(WRITTEN).not.toContain(ok.question);
    });

    it('validates the body in a whitelist (400) and never calls the AI', async () => {
      for (const body of [
        { job: CONTEXT, count: 4 },
        { job: CONTEXT, count: 0 },
        { job: { ...CONTEXT, extra: 1 } },
        { job: { ...CONTEXT, category: 'NOPE' } },
        { job: CONTEXT, unexpected: true },
      ]) {
        expect((await owner.client.post(generateUrl(), body)).status).toBe(400);
      }
      expect(
        (await owner.client.post(regenerateUrl(), { job: CONTEXT, questions: WRITTEN, index: 2 }))
          .status,
      ).toBe(400);
      expect(t.ai.calls).toHaveLength(0);
    });

    it('anti-BOLA: another org gets 403, anonymous 401', async () => {
      t.ai.respond('behavioral_questions', () => output(2));
      const other = await registerOrg(t.baseUrl, 'Intruder Written Org');
      expect((await other.client.post(generateUrl(), { job: CONTEXT })).status).toBe(403);
      expect(
        (await other.client.post(regenerateUrl(), { job: CONTEXT, questions: WRITTEN, index: 0 }))
          .status,
      ).toBe(403);
      expect((await new HttpClient(t.baseUrl).post(generateUrl(), { job: CONTEXT })).status).toBe(
        401,
      );
      expect(t.ai.calls).toHaveLength(0);
    });
  });
});
