import { randomUUID } from 'node:crypto';
import {
  reportViewSchema,
  technicalInterviewCandidateStatusSchema,
  technicalRoundDetailSchema,
  voiceRedeemResponseSchema,
  type Job,
  type JobInput,
  type TechnicalInterviewEvaluation,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  completeBody,
  completeSession,
  redeemTicket,
  runSession,
  sampleEvaluation,
  setupCandidate,
} from '../test/behavioral-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

/**
 * Modo TECHNICAL_INTERVIEW · Entrevista técnica por voz: ticket -> canje (preguntas congeladas,
 * sin la nota de lo esperado) -> cierre TECHNICAL -> EVALUATING, bloqueo de la vacante, evaluación
 * con citas verificadas, informe con las partes conductual y técnica, anti-BOLA y RLS. Nunca llama
 * a una IA real (FakeAi o fixture).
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

async function interviewStatus(interviewId: string): Promise<string | undefined> {
  const [row] = await sql<{ status: string }>(`SELECT status FROM "Interview" WHERE id = $1`, [
    interviewId,
  ]);
  return row?.status;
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

const TECHNICAL_SEGMENTS = [
  { speaker: 'interviewer' as const, text: QUESTIONS[0]?.text ?? '', startMs: 1_000, endMs: 4_000 },
  {
    speaker: 'candidate' as const,
    text: 'Usaría paginación por cursor sobre un índice compuesto de fecha e id.',
    startMs: 5_000,
    endMs: 12_000,
  },
  {
    speaker: 'interviewer' as const,
    text: QUESTIONS[1]?.text ?? '',
    startMs: 13_000,
    endMs: 16_000,
  },
  {
    speaker: 'candidate' as const,
    text: 'Filtraría por organizationId y además activaría RLS en PostgreSQL.',
    startMs: 17_000,
    endMs: 25_000,
  },
];

/** Evaluación "de la IA": dos citas reales, una inventada y una pregunta no hecha. */
function evalOutput(): TechnicalInterviewEvaluation {
  const q = (
    questionId: string,
    score: number | null,
    evidence: { segmentIndex: number; quote: string }[],
    asked = true,
  ) => ({
    questionId,
    asked,
    followUpAsked: false,
    honestUnknown: false,
    score,
    rationale: 'Fictional rationale.',
    coverage: 'Fictional coverage.',
    evidence,
  });
  return {
    questions: [
      q('t1', 4, [{ segmentIndex: 1, quote: 'paginación por cursor' }]),
      q('t2', 3, [{ segmentIndex: 3, quote: 'activaría RLS en PostgreSQL' }]),
      // Inventada: el candidato nunca lo dijo.
      q('t3', 4, [{ segmentIndex: 3, quote: 'usaría backoff exponencial con jitter' }]),
      q('t4', null, [], false),
    ],
    strengths: ['Paginación eficiente'],
    concerns: [],
    summary: 'Respuestas sólidas en las dos primeras preguntas.',
    recommendation: 'yes',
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

describe('technical interview mode (e2e, FakeAi)', () => {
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
    t.ai.respond('technical_eval', () => evalOutput());
  });

  afterAll(async () => {
    await t.close();
  });

  describe('voice technical interview', () => {
    it('runs behavioral -> technical -> evaluation -> report, without challenge or defense', async () => {
      const { candidate, interviewId } = await setupCandidate(t, owner.client, orgId, {
        job: TECHNICAL_JOB,
      });
      const statusUrl = '/v1/candidate/technical-interview';
      const status = () =>
        candidate
          .get(statusUrl)
          .then(async (r) => technicalInterviewCandidateStatusSchema.parse(await json(r)));
      expect(await status()).toMatchObject({ state: 'NOT_READY', questionCount: 6 });
      // Sin la ronda conductual cerrada no hay ticket técnico.
      expect((await candidate.post('/v1/candidate/rounds/technical/ticket')).status).toBe(409);

      // Ronda conductual: el prompt no incluye preguntas técnicas cortas (forzadas a 0).
      const behavioral = await runSession(t, candidate, { endReason: 'completed' });
      expect(behavioral.roundType ?? 'BEHAVIORAL').toBe('BEHAVIORAL');
      await t.queue.drain();
      expect(await interviewStatus(interviewId)).toBe('BEHAVIORAL');
      expect(await status()).toMatchObject({ state: 'READY', roundStatus: null });

      // El reto no existe en este modo.
      expect((await candidate.post('/v1/candidate/challenge/start')).status).toBeGreaterThanOrEqual(
        400,
      );
      expect(
        (await candidate.post('/v1/candidate/deliverable/start')).status,
      ).toBeGreaterThanOrEqual(400);
      const view = await json<{ evaluationMode: string; challenge: unknown }>(
        await candidate.get('/v1/candidate/interview'),
      );
      expect(view.evaluationMode).toBe('TECHNICAL_INTERVIEW');
      expect(view.challenge ?? null).toBeNull();

      // Ticket y canje de la entrevista técnica (persona de la defensa).
      const ticket = await json<VoiceTicketResponse>(
        await candidate.post('/v1/candidate/rounds/technical/ticket'),
      );
      expect(ticket.persona.name).toBe('Diego');
      expect(ticket.maxSeconds).toBeLessThanOrEqual(28 * 60);
      const redeemed = voiceRedeemResponseSchema.parse(
        await redeemTicket(t.baseUrl, ticket.ticket),
      );
      expect(redeemed).toMatchObject({
        roundType: 'TECHNICAL',
        promptRef: 'technical-interviewer@1',
      });
      expect(redeemed.defense).toBeUndefined();
      expect(redeemed.systemPrompt).toContain(QUESTIONS[0]?.text);
      expect(redeemed.systemPrompt).toContain(QUESTIONS[5]?.text);
      // La nota de lo esperado nunca llega al entrevistador.
      expect(redeemed.systemPrompt).not.toContain(SECRET_POINT);
      expect(await interviewStatus(interviewId)).toBe('TECHNICAL');
      expect(await status()).toMatchObject({ state: 'IN_PROGRESS' });

      // Las preguntas quedaron congeladas: cambiar la vacante ya no es posible (409).
      const [{ jobId } = { jobId: '' }] = await sql<{ jobId: string }>(
        `SELECT "jobId" FROM "Interview" WHERE id = $1`,
        [interviewId],
      );
      const locked = await owner.client.patch(`/v1/orgs/${orgId}/jobs/${jobId}`, {
        technicalInterviewQuestions: QUESTIONS.slice(0, 5),
      });
      expect(locked.status).toBe(409);
      const job = await json<Job>(await owner.client.get(`/v1/orgs/${orgId}/jobs/${jobId}`));
      expect(job.evaluationLocked).toBe(true);
      // Cambiar otra cosa (el título) sí se puede.
      expect(
        (await owner.client.patch(`/v1/orgs/${orgId}/jobs/${jobId}`, { title: 'Backend Sr' }))
          .status,
      ).toBe(200);

      const done = await completeSession(
        t.baseUrl,
        redeemed.voiceSessionId,
        completeBody({
          endReason: 'completed',
          durationMs: 20 * 60_000,
          segments: TECHNICAL_SEGMENTS,
          recording: {
            key: redeemed.recordingKey,
            mimeType: 'audio/ogg',
            durationMs: 20 * 60_000,
            bytes: 3,
          },
        }),
      );
      expect(done.status).toBe(202);
      await t.queue.drain();

      // Evaluación con citas verificadas y su prompt.
      const detail = technicalRoundDetailSchema.parse(
        await json(await owner.client.get(`/v1/orgs/${orgId}/interviews/${interviewId}/technical`)),
      );
      expect(detail.status).toBe('EVALUATED');
      expect(detail.questions.map((q) => q.id)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
      expect(detail.questions[0]?.expectedPoints).toBe(SECRET_POINT);
      const result = detail.evaluation?.result;
      expect(detail.evaluation?.promptRef).toBe('technical-eval@1');
      expect(detail.evaluation?.discardedEvidence).toBe(1);
      expect(result?.questions[0]).toMatchObject({
        score: 4,
        evidence: [{ segmentIndex: 1, quote: 'paginación por cursor', startMs: 5_000 }],
      });
      expect(result?.questions[2]).toMatchObject({ questionId: 't3', score: null, evidence: [] });
      // Puntúan t1 (4) y t2 (3); t3 queda sin puntaje (cita inventada) y t4-t6 no se hicieron
      // (cuentan 0): (4 + 3) / ((2 + 3) * 4) = 35.
      expect(detail.score).toBe(35);
      expect(detail.hasRecording).toBe(true);

      // Informe: solo las partes conductual y técnica, con los pesos del modo.
      const report = reportViewSchema.parse(
        await json(await owner.client.get(`/v1/orgs/${orgId}/interviews/${interviewId}/report`)),
      );
      expect(report.evaluationMode).toBe('TECHNICAL_INTERVIEW');
      expect(report.status).toBe('READY');
      expect(report.parts.map((p) => [p.key, p.weight])).toEqual([
        ['behavioral', 30],
        ['technical', 70],
      ]);
      expect(report.promptRef).toBe('verdict-technical@1#fixture');
      expect(await interviewStatus(interviewId)).toBe('COMPLETED');
      // Nunca se usó la IA de la defensa ni de la calificación.
      expect(t.ai.calls.map((c) => c.task)).not.toContain('defense_bank');
      expect(t.ai.calls.map((c) => c.task)).not.toContain('defense_eval');
    });

    it('a CHALLENGE job never issues a technical ticket and the defense ticket refuses technical jobs', async () => {
      const challenge = await setupCandidate(t, owner.client, orgId);
      await runSession(t, challenge.candidate, { endReason: 'completed' });
      await t.queue.drain();
      expect((await challenge.candidate.post('/v1/candidate/rounds/technical/ticket')).status).toBe(
        409,
      );
      const technical = await setupCandidate(t, owner.client, orgId, { job: TECHNICAL_JOB });
      await runSession(t, technical.candidate, { endReason: 'completed' });
      await t.queue.drain();
      expect((await technical.candidate.post('/v1/candidate/rounds/defense/ticket')).status).toBe(
        409,
      );
    });

    it('a disconnect keeps the round open and reconnects with a resume prompt', async () => {
      const { candidate, interviewId } = await setupCandidate(t, owner.client, orgId, {
        job: TECHNICAL_JOB,
      });
      await runSession(t, candidate, { endReason: 'completed' });
      await t.queue.drain();
      const first = await json<VoiceTicketResponse>(
        await candidate.post('/v1/candidate/rounds/technical/ticket'),
      );
      const r1 = await redeemTicket(t.baseUrl, first.ticket);
      expect(
        (
          await completeSession(
            t.baseUrl,
            r1.voiceSessionId,
            completeBody({
              endReason: 'disconnected',
              durationMs: 60_000,
              segments: TECHNICAL_SEGMENTS,
            }),
          )
        ).status,
      ).toBe(202);
      expect(await interviewStatus(interviewId)).toBe('TECHNICAL');
      const second = await json<VoiceTicketResponse>(
        await candidate.post('/v1/candidate/rounds/technical/ticket'),
      );
      expect(second.elapsedSeconds).toBe(60);
      const r2 = await redeemTicket(t.baseUrl, second.ticket);
      expect(r2.resumed).toBe(true);
      // El mismo set congelado (una sola fila por entrevista).
      const sets = await sql<{ n: string }>(
        `SELECT count(*) AS n FROM "TechnicalQuestionSet" WHERE "interviewId" = $1`,
        [interviewId],
      );
      expect(sets[0]?.n).toBe('1');
    });

    it('anti-BOLA on the recruiter routes and RLS on the frozen questions', async () => {
      const { candidate, interviewId } = await setupCandidate(t, owner.client, orgId, {
        job: TECHNICAL_JOB,
      });
      const base = `/v1/orgs/${orgId}/interviews/${interviewId}/technical`;
      // Sin ronda todavía: 404.
      expect((await owner.client.get(base)).status).toBe(404);
      expect((await owner.client.get(`${base}/recording`)).status).toBe(404);
      await runSession(t, candidate, { endReason: 'completed' });
      await t.queue.drain();
      await json(await candidate.post('/v1/candidate/rounds/technical/ticket'));

      const other = await registerOrg(t.baseUrl, 'Technical Intruder');
      const otherOrg = other.session.organization.id;
      expect((await other.client.get(base)).status).toBe(403);
      expect(
        (await other.client.get(`/v1/orgs/${otherOrg}/interviews/${interviewId}/technical`)).status,
      ).toBe(404);
      expect((await new HttpClient(t.baseUrl).get(base)).status).toBe(401);
      // El candidato nunca llega a las rutas del reclutador.
      expect((await candidate.get(base)).status).toBe(401);
      const recruiter = await inviteRecruiter(t, owner.client, orgId);
      expect((await recruiter.get(base)).status).toBe(200);

      await withPg(TEST_DB.appUrl, async (pg) => {
        const { rows } = await pg.query<{ n: string }>(
          'SELECT count(*) AS n FROM "TechnicalQuestionSet"',
        );
        expect(rows[0]?.n).toBe('0');
        await pg.query('BEGIN');
        await pg.query("SELECT set_config('app.current_org', $1, true)", [otherOrg]);
        const scoped = await pg.query<{ n: string }>(
          'SELECT count(*) AS n FROM "TechnicalQuestionSet" WHERE "interviewId" = $1',
          [interviewId],
        );
        expect(scoped.rows[0]?.n).toBe('0');
        await pg.query('ROLLBACK');
        await pg.query('BEGIN');
        await pg.query("SELECT set_config('app.current_org', $1, true)", [orgId]);
        await expect(
          pg.query(`UPDATE "TechnicalQuestionSet" SET questions = '[]'`),
        ).rejects.toThrow(/permission denied/);
        await pg.query('ROLLBACK');
      });
    });

    it('a failed evaluation still builds the report with the technical part missing', async () => {
      t.ai.respond('technical_eval', () => {
        throw new Error('boom');
      });
      const { candidate, interviewId } = await setupCandidate(t, owner.client, orgId, {
        job: TECHNICAL_JOB,
      });
      await runSession(t, candidate, { endReason: 'completed' });
      await t.queue.drain();
      const ticket = await json<VoiceTicketResponse>(
        await candidate.post('/v1/candidate/rounds/technical/ticket'),
      );
      const redeemed = await redeemTicket(t.baseUrl, ticket.ticket);
      await completeSession(
        t.baseUrl,
        redeemed.voiceSessionId,
        completeBody({ endReason: 'candidate_finished', segments: TECHNICAL_SEGMENTS }),
      );
      await t.queue.drain();
      const detail = technicalRoundDetailSchema.parse(
        await json(await owner.client.get(`/v1/orgs/${orgId}/interviews/${interviewId}/technical`)),
      );
      expect(detail.status).toBe('FAILED');
      const report = reportViewSchema.parse(
        await json(await owner.client.get(`/v1/orgs/${orgId}/interviews/${interviewId}/report`)),
      );
      expect(report.missingParts).toContain('technical');
    });
  });
});
