import { AiError } from '@hiremind/ai';
import { challengeDetailSchema, type Job } from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createChallengeJob,
  getChallenge,
  publishChallenge,
  sampleGeneratedChallenge,
} from '../test/challenge-fixtures.js';
import { createCandidate, createInterview, tokenFromLink } from '../test/hiring-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import {
  ChallengeGenerationProcessor,
  TECHNICAL_INTERVIEW_SKIP_REASON,
} from './challenge-gen.processor.js';

/**
 * Modo TECHNICAL_INTERVIEW: una vacante con entrevista técnica por voz nunca genera reto de código
 * (HUs + tests ocultos). Ni el endpoint manual, ni el cambio de modo con una generación pendiente,
 * ni una tarea encolada que corre después del cambio llaman a la IA. Lo ya generado se conserva y
 * vuelve a servir al regresar a CHALLENGE. Solo IA falsa (nunca la key de pago).
 */

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

const QUESTIONS = [
  '¿Cómo diseñarías la paginación de un endpoint con millones de filas?',
  '¿Cómo aislarías los datos de cada empresa en una base compartida?',
  '¿Qué estrategia de reintentos usarías al llamar a un proveedor externo?',
  '¿Cómo detectarías y corregirías una consulta lenta en producción?',
  '¿Cómo versionarías una API pública sin romper a los clientes?',
].map((text) => ({ text, expectedPoints: null }));

const TO_TECHNICAL = {
  evaluationMode: 'TECHNICAL_INTERVIEW',
  technicalInterviewQuestions: QUESTIONS,
};

describe('no code challenge for technical-interview jobs (e2e)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;
  let processor: ChallengeGenerationProcessor;

  const base = (jobId: string) => `/v1/orgs/${orgId}/jobs/${jobId}/challenge`;
  const genCalls = () => t.ai.calls.filter((c) => c.task.endsWith('_gen')).length;

  async function setMode(jobId: string, body: Record<string, unknown>): Promise<Job> {
    const res = await owner.patch(`/v1/orgs/${orgId}/jobs/${jobId}`, body);
    expect(res.status).toBe(200);
    return (await res.json()) as Job;
  }

  async function technicalJob(): Promise<Job> {
    const job = await createChallengeJob(owner, orgId);
    return setMode(job.id, TO_TECHNICAL);
  }

  async function challengeRow(jobId: string) {
    const [row] = await sql<{
      id: string;
      status: string;
      generation: number;
      failureReason: string | null;
      title: string | null;
    }>(
      `SELECT id, status, generation, "failureReason", title FROM "Challenge" WHERE "jobId" = $1`,
      [jobId],
    );
    return row;
  }

  /**
   * Reto en GENERATING con su tarea pendiente de correr: se genera con un fallo controlado de la
   * IA (queda FAILED) y se devuelve a GENERATING, como si la tarea siguiera en la cola.
   */
  async function pendingGeneration(jobId: string) {
    t.ai.queue('challenge_gen', () => {
      throw new AiError('budget_exceeded', 'test');
    });
    expect((await owner.post(`${base(jobId)}/generate`)).status).toBe(202);
    await t.queue.drain();
    const row = await challengeRow(jobId);
    if (row === undefined) throw new Error('missing challenge');
    await sql(
      `UPDATE "Challenge" SET status = 'GENERATING', "failureReason" = NULL WHERE id = $1`,
      [row.id],
    );
    return row;
  }

  beforeAll(async () => {
    t = await createTestApp();
    processor = t.app.get(ChallengeGenerationProcessor);
    const registered = await registerOrg(t.baseUrl, 'TI Gating Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  beforeEach(() => {
    t.ai.reset();
    t.ai.respond('challenge_gen', () => sampleGeneratedChallenge());
  });

  afterAll(async () => {
    await t.close();
  });

  it('manual generation on a TECHNICAL_INTERVIEW job is a 409 with an error code and no AI call', async () => {
    const job = await technicalJob();
    for (const body of [
      undefined,
      { source: { kind: 'builtin' } },
      { source: { kind: 'org_repo' } },
    ]) {
      const res = await owner.post(`${base(job.id)}/generate`, body);
      expect(res.status, JSON.stringify(body)).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'challenge_not_applicable' });
    }
    await t.queue.drain();
    expect(genCalls()).toBe(0);
    expect(t.ai.calls).toHaveLength(0);
    expect(await challengeRow(job.id)).toBeUndefined();
    // No cuenta para la cuota diaria de generaciones.
    const audits = await sql(
      `SELECT 1 FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'challenge.generation_requested' AND after->>'jobId' = $2`,
      [orgId, job.id],
    );
    expect(audits).toHaveLength(0);
  });

  it('anti-BOLA: another org gets 404 (not the mode) on a technical job of org A', async () => {
    const job = await technicalJob();
    const other = await registerOrg(t.baseUrl, 'TI Gating Intruder');
    const otherOrg = other.session.organization.id;
    for (const path of ['generate', 'publish']) {
      expect(
        (await other.client.post(`/v1/orgs/${otherOrg}/jobs/${job.id}/challenge/${path}`)).status,
      ).toBe(404);
      expect((await other.client.post(`${base(job.id)}/${path}`)).status).toBe(403);
    }
    expect(t.ai.calls).toHaveLength(0);
  });

  it('switching to TECHNICAL_INTERVIEW cancels a pending generation; the queued task never calls the AI', async () => {
    const job = await createChallengeJob(owner, orgId);
    const pending = await pendingGeneration(job.id);
    const before = genCalls();

    await setMode(job.id, TO_TECHNICAL);
    expect(await challengeRow(job.id)).toMatchObject({
      status: 'FAILED',
      failureReason: TECHNICAL_INTERVIEW_SKIP_REASON,
    });
    const cancelled = await sql(
      `SELECT 1 FROM "AuditLog" WHERE action = 'challenge.generation_cancelled' AND "targetId" = $1`,
      [pending.id],
    );
    expect(cancelled).toHaveLength(1);

    // La tarea que seguía en la cola corre después: no hace nada.
    await processor.process({
      organizationId: orgId,
      challengeId: pending.id,
      generation: pending.generation,
    });
    expect(genCalls()).toBe(before);
  });

  it('a queued task re-checks the job mode at run time and skips without calling the AI', async () => {
    const job = await createChallengeJob(owner, orgId);
    const pending = await pendingGeneration(job.id);
    const before = genCalls();
    // El modo cambia por fuera del PATCH (otra réplica, carrera): la tarea lo vuelve a mirar.
    await sql(
      `UPDATE "Job" SET "evaluationMode" = 'TECHNICAL_INTERVIEW', "technicalQuestions" = 0, "technicalInterviewQuestions" = $2::jsonb WHERE id = $1`,
      [job.id, JSON.stringify(QUESTIONS)],
    );
    await processor.process({
      organizationId: orgId,
      challengeId: pending.id,
      generation: pending.generation,
    });
    expect(genCalls()).toBe(before);
    expect(await challengeRow(job.id)).toMatchObject({
      status: 'FAILED',
      failureReason: TECHNICAL_INTERVIEW_SKIP_REASON,
    });
  });

  it('keeps an already generated challenge (no deletion), refuses to publish it, and generation works again back in CHALLENGE', async () => {
    const job = await createChallengeJob(owner, orgId);
    t.ai.respond('challenge_gen', () => sampleGeneratedChallenge());
    expect((await owner.post(`${base(job.id)}/generate`)).status).toBe(202);
    await t.queue.drain();
    const generated = await challengeRow(job.id);
    expect(generated?.status).toBe('VALIDATING');
    expect(generated?.title).not.toBeNull();

    await setMode(job.id, TO_TECHNICAL);
    // Se conserva tal cual (agregar, nunca borrar).
    expect(await challengeRow(job.id)).toMatchObject({
      status: 'VALIDATING',
      title: generated?.title,
    });
    await sql(`UPDATE "Challenge" SET status = 'READY_FOR_REVIEW' WHERE id = $1`, [generated?.id]);
    const publish = await owner.post(`${base(job.id)}/publish`);
    expect(publish.status).toBe(409);
    expect(await publish.json()).toMatchObject({ error: 'challenge_not_applicable' });

    // De vuelta a CHALLENGE: se puede publicar y regenerar.
    await setMode(job.id, { evaluationMode: 'CHALLENGE' });
    const before = genCalls();
    await sql(`UPDATE "Challenge" SET status = 'FAILED' WHERE id = $1`, [generated?.id]);
    const res = await owner.post(`${base(job.id)}/generate`);
    expect(res.status).toBe(202);
    expect(challengeDetailSchema.parse(await res.json()).status).toBe('GENERATING');
    await t.queue.drain();
    expect(genCalls()).toBe(before + 1);
    expect((await getChallenge(owner, orgId, job.id)).status).toBe('VALIDATING');
  });

  it('candidates of a technical job never get a challenge stage, even with a leftover published challenge', async () => {
    const job = await createChallengeJob(owner, orgId);
    await publishChallenge(t, owner, orgId, job.id);
    await setMode(job.id, TO_TECHNICAL);

    const created = await createCandidate(owner, orgId);
    await t.queue.drain();
    const interview = await createInterview(owner, orgId, job.id, created.id);
    const candidate = new HttpClient(t.baseUrl);
    expect(
      (
        await candidate.post('/v1/candidate/sessions', {
          token: tokenFromLink(interview.devOnlyMagicLink),
        })
      ).status,
    ).toBe(200);
    expect(
      (await candidate.post('/v1/candidate/consent', { accepted: true, consentVersion: '2026-12' }))
        .status,
    ).toBe(200);

    const view = (await (await candidate.get('/v1/candidate/interview')).json()) as {
      challenge?: unknown;
    };
    expect(view.challenge ?? null).toBeNull();
    const github = await candidate.post('/v1/candidate/challenge/github', { username: 'octocat' });
    expect(github.status).toBe(409);
    expect((await candidate.post('/v1/candidate/challenge/start')).status).toBe(409);
    expect((await candidate.get('/v1/candidate/case')).status).toBe(404);

    const rounds = await sql(
      `SELECT 1 FROM "Round" WHERE "interviewId" = $1 AND type = 'CHALLENGE'`,
      [interview.id],
    );
    expect(rounds).toHaveLength(0);
    const repos = await sql(`SELECT 1 FROM "CandidateRepo" WHERE "interviewId" = $1`, [
      interview.id,
    ]);
    expect(repos).toHaveLength(0);
  });
});
