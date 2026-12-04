import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AiError } from '@hiremind/ai';
import {
  defenseBankViewSchema,
  defenseCandidateStatusSchema,
  defenseRoundDetailSchema,
  defenseSnapshotSchema,
  voiceRedeemResponseSchema,
  type DefenseBankOutput,
  type DefenseBankView,
  type DefenseEvaluation,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { completeBody, completeSession, redeemTicket } from '../test/behavioral-fixtures.js';
import {
  postRunnerResult,
  postWebhook,
  pushPayload,
  randomSha,
} from '../test/challenge-fixtures.js';
import { setupRoleCandidate } from '../test/roles-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { DEFENSE_BANK_JOB } from './defense-bank.processor.js';
import { submissionSections } from './defense-sections.js';

/**
 * F6 · Defensa: banco con anclas verificadas, ticket/canje con la lista blanca de resaltados,
 * snapshot solo durante la sesión, cierre DEFENSE -> EVALUATING, evaluación con citas verificadas,
 * anti-BOLA y fallos de IA controlados. Nunca llama a una IA real (FakeAi o modo fixture).
 */

const DEMO = resolve(import.meta.dirname, '../../../../demo-solutions');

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

const demoJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(resolve(DEMO, path), 'utf8')) as unknown;

const firstWords = (text: string, n = 6) =>
  (text.split('\n')[0] ?? '').split(' ').slice(0, n).join(' ');

const SECRET_KEY_POINT = 'Menciona el riesgo de saturar la barra en hora pico';

async function interviewStatus(interviewId: string): Promise<string | undefined> {
  const [row] = await sql<{ status: string }>(`SELECT status FROM "Interview" WHERE id = $1`, [
    interviewId,
  ]);
  return row?.status;
}

describe('defense (e2e, FakeAi)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;
  let orgCount = 0;
  let deliverable: unknown;

  beforeAll(async () => {
    t = await createTestApp({
      env: {
        CHALLENGE_GEN_SOURCE: 'fixture',
        GRADING_AI_SOURCE: 'fixture',
        DEFENSE_AI_SOURCE: 'ai',
      },
    });
    deliverable = await demoJson('product-cafe-altura/deliverable.json');
  });

  beforeEach(async () => {
    orgCount += 1;
    const registered = await registerOrg(t.baseUrl, `Defense Org ${String(orgCount)}`);
    owner = registered.client;
    orgId = registered.session.organization.id;
    t.ai.respond('defense_bank', () => bankOutput());
    t.ai.respond('defense_eval', () => evalOutput());
  });

  afterAll(async () => {
    await t.close();
  });

  /** Banco "de la IA": 3 anclas reales y 3 inventadas (archivo, cita y duplicada). */
  function bankOutput(): DefenseBankOutput {
    const sections = new Map(submissionSections('PRODUCT', deliverable).map((s) => [s.ref, s]));
    const quote = (ref: string) => firstWords(sections.get(ref)?.text ?? '');
    const q = (
      kind: 'decision' | 'scenario' | 'missing',
      ref: string,
      text: string,
    ): DefenseBankOutput['questions'][number] => ({
      kind,
      question: `Pregunta de ${kind} sobre ${ref}: ¿cómo lo defiendes?`,
      anchor: { kind: 'evidence', ref, quote: text },
      keyPoints: [SECRET_KEY_POINT, 'Propone una alternativa concreta'],
      followUps: ['¿Qué harías distinto?'],
      rationale: 'Vale la pena preguntarlo por la calificación.',
    });
    return {
      questions: [
        q('decision', 'story-1', quote('story-1')),
        q('scenario', 'invented-section', 'texto que no existe'),
        q('scenario', 'mvp', quote('mvp')),
        q('decision', 'mvp', 'una frase que el candidato nunca escribió'),
        q('missing', 'risks', quote('risks')),
        q('decision', 'story-1', quote('story-1')),
      ],
    };
  }

  /** Evaluación "de la IA": una cita real, una inventada y un "no sé" honesto. */
  function evalOutput(): DefenseEvaluation {
    const dim = (score: number, evidence: { segmentIndex: number; quote: string }[]) => ({
      score,
      rationale: 'r',
      evidence,
    });
    return {
      questions: [
        {
          questionId: 'q1',
          asked: true,
          honestUnknown: false,
          keyPoints: [
            {
              index: 0,
              covered: true,
              evidence: [{ segmentIndex: 1, quote: 'priorizamos pedir y pagar' }],
            },
            { index: 1, covered: true, evidence: [{ segmentIndex: 1, quote: 'usamos kafka' }] },
          ],
          understanding: dim(4, [{ segmentIndex: 1, quote: 'priorizamos pedir y pagar' }]),
          communication: dim(4, [{ segmentIndex: 0, quote: 'cómo lo defiendes' }]),
          coherence: dim(4, [{ segmentIndex: 1, quote: 'baja la fila' }]),
          summary: 'Defendió la prioridad con su texto.',
        },
        {
          questionId: 'q3',
          asked: true,
          honestUnknown: true,
          keyPoints: [{ index: 0, covered: false, evidence: [] }],
          understanding: dim(2, [{ segmentIndex: 3, quote: 'no sé' }]),
          communication: dim(3, [{ segmentIndex: 3, quote: 'tendría que medirlo' }]),
          coherence: dim(4, [{ segmentIndex: 3, quote: 'tendría que medirlo' }]),
          summary: 'Reconoció que no sabía.',
        },
      ],
      strengths: ['Prioriza con datos'],
      concerns: [],
      summary: 'Defensa razonable.',
      recommendation: 'yes',
    };
  }

  const bankUrl = (interviewId: string, org = orgId) =>
    `/v1/orgs/${org}/interviews/${interviewId}/defense/bank`;

  async function bank(interviewId: string): Promise<DefenseBankView> {
    return defenseBankViewSchema.parse(await json(await owner.get(bankUrl(interviewId))));
  }

  /** PRODUCT entregado y calificado (fixture): la entrevista entra en DEFENSE y se arma el banco. */
  async function productInDefense() {
    const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
    await json(await candidate.post('/v1/candidate/deliverable/start'));
    await json(await candidate.post('/v1/candidate/deliverable/submit', deliverable));
    await t.queue.drain();
    return { candidate, interviewId };
  }

  it('bank: verifies anchors, discards invented ones, picks one question per kind', async () => {
    const { candidate, interviewId } = await productInDefense();
    expect(await interviewStatus(interviewId)).toBe('DEFENSE');
    const view = await bank(interviewId);
    expect(view).toMatchObject({
      status: 'READY',
      mode: 'evidence',
      personaKind: 'stakeholder',
      attempt: 1,
      discarded: 3,
      promptRef: 'defense-bank@1',
      failureReason: null,
      canRegenerate: true,
    });
    expect(view.aiCallIds).toHaveLength(1);
    expect(view.questions.map((q) => [q.id, q.status, q.discardReason, q.order])).toEqual([
      ['q1', 'selected', null, 1],
      ['q2', 'discarded', 'section_not_found', null],
      ['q3', 'selected', null, 2],
      ['q4', 'discarded', 'quote_not_found', null],
      ['q5', 'selected', null, 3],
      ['q6', 'discarded', 'duplicate', null],
    ]);
    const q1 = view.questions[0];
    expect(q1?.anchor).toMatchObject({ kind: 'evidence', ref: 'story-1', label: 'Story 1' });
    expect(q1?.anchor.excerpt.length).toBeGreaterThan(10);

    // El candidato ve el estado, nunca el banco.
    const status = defenseCandidateStatusSchema.parse(
      await json(await candidate.get('/v1/candidate/defense')),
    );
    expect(status).toMatchObject({ state: 'READY', mode: 'evidence', reconnectsLeft: 2 });
    expect(JSON.stringify(status)).not.toContain(SECRET_KEY_POINT);

    // Idempotente: una tarea repetida no gasta IA ni cambia el banco.
    const calls = t.ai.calls.length;
    await t.queue.enqueue(DEFENSE_BANK_JOB, { organizationId: orgId, bankId: view.id, attempt: 1 });
    await t.queue.drain();
    expect(t.ai.calls.length).toBe(calls);
    expect((await bank(interviewId)).updatedAt).toBe(view.updatedAt);
  });

  it('session: ticket, redeem with whitelist, snapshot only while live, highlights and evaluation', async () => {
    const { candidate, interviewId } = await productInDefense();
    // Sin sesión activa: el snapshot no se entrega.
    expect((await candidate.get('/v1/candidate/defense/snapshot')).status).toBe(409);
    const ticket = await json<VoiceTicketResponse>(
      await candidate.post('/v1/candidate/rounds/defense/ticket'),
    );
    expect(ticket.persona.role).toBe('DEFENSE');
    // Ticket emitido pero sin canjear: todavía no.
    expect((await candidate.get('/v1/candidate/defense/snapshot')).status).toBe(409);

    const redeemed = voiceRedeemResponseSchema.parse(await redeemTicket(t.baseUrl, ticket.ticket));
    expect(redeemed.roundType).toBe('DEFENSE');
    expect(redeemed.promptRef).toBe('defense-interviewer@2');
    expect(redeemed.defense?.mode).toBe('evidence');
    expect(redeemed.defense?.questions.map((q) => q.id)).toEqual(['q1', 'q3', 'q5']);
    expect(redeemed.defense?.refs).toContain('story-1');
    expect(redeemed.defense?.files).toEqual([]);
    expect(redeemed.systemPrompt).toContain('story-1');
    // El entrevistador nunca recibe los puntos clave esperados.
    expect(redeemed.systemPrompt).not.toContain(SECRET_KEY_POINT);
    expect(await interviewStatus(interviewId)).toBe('DEFENSE');

    const snapRes = await candidate.get('/v1/candidate/defense/snapshot');
    expect(snapRes.status).toBe(200);
    expect(snapRes.headers.get('cache-control')).toContain('no-store');
    const snapshot = defenseSnapshotSchema.parse(await snapRes.json());
    expect(snapshot.mode === 'evidence' ? snapshot.items.map((i) => i.ref) : []).toContain('mvp');
    expect(JSON.stringify(snapshot)).not.toContain(SECRET_KEY_POINT);

    const segments = [
      {
        speaker: 'interviewer' as const,
        text: 'Pregunta de decision sobre story-1: ¿cómo lo defiendes?',
        startMs: 1_000,
        endMs: 4_000,
      },
      {
        speaker: 'candidate' as const,
        text: 'Priorizamos pedir y pagar porque baja la fila desde el primer día.',
        startMs: 5_000,
        endMs: 9_000,
      },
      {
        speaker: 'interviewer' as const,
        text: '¿Qué pasa si el piloto se triplica?',
        startMs: 10_000,
        endMs: 12_000,
      },
      {
        speaker: 'candidate' as const,
        text: 'Honestamente no sé, tendría que medirlo con datos reales.',
        startMs: 13_000,
        endMs: 16_000,
      },
    ];
    const res = await completeSession(
      t.baseUrl,
      redeemed.voiceSessionId,
      completeBody({
        endReason: 'completed',
        durationMs: 120_000,
        segments,
        recording: {
          key: redeemed.recordingKey,
          mimeType: 'audio/ogg',
          durationMs: 120_000,
          bytes: 2048,
        },
        highlights: [
          { kind: 'evidence', questionId: 'q1', ref: 'story-1', atMs: 2_000 },
          { kind: 'evidence', questionId: 'q1', ref: 'not-a-section', atMs: 3_000 },
          { kind: 'evidence', questionId: 'q2', ref: 'story-1', atMs: 3_500 },
          {
            kind: 'code',
            questionId: 'q1',
            path: 'src/app.ts',
            startLine: 1,
            endLine: 2,
            atMs: 4_000,
          },
          { kind: 'evidence', questionId: 'q3', ref: 'mvp', atMs: 999_000 },
        ],
      }),
    );
    expect(res.status).toBe(202);
    await t.queue.drain();
    // F7: con la defensa evaluada se arma el informe (modo fixture) y la entrevista se cierra.
    expect(await interviewStatus(interviewId)).toBe('COMPLETED');
    // Cerrada: ni snapshot ni ticket nuevo.
    expect((await candidate.get('/v1/candidate/defense/snapshot')).status).not.toBe(200);
    expect(
      (await candidate.post('/v1/candidate/rounds/defense/ticket')).status,
    ).toBeGreaterThanOrEqual(400);

    const detail = defenseRoundDetailSchema.parse(
      await json(await owner.get(`/v1/orgs/${orgId}/interviews/${interviewId}/defense`)),
    );
    expect(detail.status).toBe('EVALUATED');
    expect(detail.hasRecording).toBe(true);
    expect(detail.questions.map((q) => [q.id, q.order, q.kind])).toEqual([
      ['q1', 1, 'decision'],
      ['q3', 2, 'scenario'],
      ['q5', 3, 'missing'],
    ]);
    // Solo el resaltado de la lista blanca, con tiempo relativo a la ronda.
    expect(detail.highlights).toEqual([
      { kind: 'evidence', seq: 0, questionId: 'q1', ref: 'story-1', atMs: 2_000 },
    ]);
    const evaluation = detail.evaluation;
    expect(evaluation?.promptRef).toBe('defense-eval@1');
    expect(evaluation?.bankPromptRef).toBe('defense-bank@1');
    const [q1, q3, q5] = evaluation?.result.questions ?? [];
    expect(q1?.keyPoints).toEqual([
      {
        index: 0,
        covered: true,
        evidence: [{ segmentIndex: 1, quote: 'priorizamos pedir y pagar', startMs: 5_000 }],
      },
      { index: 1, covered: false, evidence: [] },
    ]);
    expect(q1?.communication.score).toBeNull();
    expect(q3).toMatchObject({ honestUnknown: true, coherence: { score: 4 } });
    expect(q5).toMatchObject({ questionId: 'q5', asked: false });
    // "usamos kafka" (inventada) y la cita del entrevistador.
    expect(evaluation?.discardedEvidence).toBe(2);
    expect(detail.score).not.toBeNull();
    const recording = await owner.get(
      `/v1/orgs/${orgId}/interviews/${interviewId}/defense/recording`,
    );
    expect(recording.status).toBe(200);
    // Con la sesión empezada ya no se puede regenerar.
    expect((await owner.post(`${bankUrl(interviewId)}/regenerate`)).status).toBe(409);
    expect((await bank(interviewId)).canRegenerate).toBe(false);
  });

  it('reconnection: a dropped session keeps the round open and the timeline continues', async () => {
    const { candidate, interviewId } = await productInDefense();
    const first = await redeemTicket(
      t.baseUrl,
      (await json<VoiceTicketResponse>(await candidate.post('/v1/candidate/rounds/defense/ticket')))
        .ticket,
    );
    expect(first.resumed).toBe(false);
    const dropped = await completeSession(
      t.baseUrl,
      first.voiceSessionId,
      completeBody({
        endReason: 'disconnected',
        durationMs: 30_000,
        highlights: [{ kind: 'evidence', questionId: 'q1', ref: 'story-1', atMs: 1_000 }],
      }),
    );
    expect(dropped.status).toBe(202);
    expect(await interviewStatus(interviewId)).toBe('DEFENSE');
    const status = defenseCandidateStatusSchema.parse(
      await json(await candidate.get('/v1/candidate/defense')),
    );
    expect(status).toMatchObject({ state: 'IN_PROGRESS', reconnectsLeft: 2 });
    const ticket = await json<VoiceTicketResponse>(
      await candidate.post('/v1/candidate/rounds/defense/ticket'),
    );
    expect(ticket.elapsedSeconds).toBe(30);
    const second = voiceRedeemResponseSchema.parse(await redeemTicket(t.baseUrl, ticket.ticket));
    expect(second.resumed).toBe(true);
    expect(second.maxSeconds).toBe(15 * 60 - 30);
    await completeSession(
      t.baseUrl,
      second.voiceSessionId,
      completeBody({
        endReason: 'completed',
        durationMs: 10_000,
        highlights: [{ kind: 'evidence', questionId: 'q3', ref: 'mvp', atMs: 2_000 }],
      }),
    );
    await t.queue.drain();
    const detail = defenseRoundDetailSchema.parse(
      await json(await owner.get(`/v1/orgs/${orgId}/interviews/${interviewId}/defense`)),
    );
    expect(detail.highlights.map((h) => [h.seq, h.questionId, h.atMs])).toEqual([
      [0, 'q1', 1_000],
      [1, 'q3', 32_000],
    ]);
    // Sin respuestas del candidato: evaluación vacía sin gastar IA.
    expect(detail.evaluation?.provider).toBe('none');
    expect(detail.evaluation?.result.questions.every((q) => !q.asked)).toBe(true);
    expect(t.ai.calls.some((c) => c.task === 'defense_eval' && c.organizationId === orgId)).toBe(
      false,
    );
    // F7: el informe (modo fixture) cierra la entrevista.
    expect(await interviewStatus(interviewId)).toBe('COMPLETED');
  });

  it('budget exhausted: bank UNAVAILABLE (controlled), candidate blocked, recruiter regenerates', async () => {
    t.ai.respond('defense_bank', () => {
      throw new AiError('budget_exceeded', 'Monthly budget reached');
    });
    const { candidate, interviewId } = await productInDefense();
    const failed = await bank(interviewId);
    expect(failed).toMatchObject({
      status: 'UNAVAILABLE',
      failureReason: 'budget_exceeded',
      questions: [],
      canRegenerate: true,
    });
    // Sin reintentos para un tope agotado: una sola llamada.
    expect(
      t.ai.calls.filter((c) => c.task === 'defense_bank' && c.organizationId === orgId),
    ).toHaveLength(1);
    expect(
      defenseCandidateStatusSchema.parse(await json(await candidate.get('/v1/candidate/defense')))
        .state,
    ).toBe('UNAVAILABLE');
    expect((await candidate.post('/v1/candidate/rounds/defense/ticket')).status).toBe(409);
    const [audit] = await sql<{ after: { reason: string } }>(
      `SELECT "after" FROM "AuditLog" WHERE action = 'defense_bank.unavailable' AND "targetId" = $1`,
      [interviewId],
    );
    expect(audit?.after.reason).toBe('budget_exceeded');

    t.ai.respond('defense_bank', () => bankOutput());
    const regenerated = defenseBankViewSchema.parse(
      await json(await owner.post(`${bankUrl(interviewId)}/regenerate`), 202),
    );
    expect(regenerated).toMatchObject({ status: 'PENDING', attempt: 2 });
    await t.queue.drain();
    const ready = await bank(interviewId);
    expect(ready).toMatchObject({ status: 'READY', attempt: 2, failureReason: null });
    // Solo las AiCall del intento vigente.
    expect(ready.aiCallIds).toHaveLength(1);
    expect(
      defenseCandidateStatusSchema.parse(await json(await candidate.get('/v1/candidate/defense')))
        .state,
    ).toBe('READY');
  });

  it('fewer than 3 verifiable anchors -> UNAVAILABLE not_enough_questions', async () => {
    t.ai.respond('defense_bank', () => {
      const out = bankOutput();
      return {
        questions: out.questions.map((q) => ({
          ...q,
          anchor: { kind: 'evidence' as const, ref: 'mvp', quote: 'texto inventado por el modelo' },
        })),
      };
    });
    const { interviewId } = await productInDefense();
    const view = await bank(interviewId);
    expect(view).toMatchObject({
      status: 'UNAVAILABLE',
      failureReason: 'not_enough_questions',
      discarded: 6,
    });
    expect(view.questions.every((q) => q.status === 'discarded')).toBe(true);
  });

  it('invalid AI output is retried and then fails in a controlled way', async () => {
    t.ai.respond('defense_bank', () => ({ questions: [{ kind: 'decision' }] }));
    const { interviewId } = await productInDefense();
    expect(await bank(interviewId)).toMatchObject({
      status: 'UNAVAILABLE',
      failureReason: 'invalid_output',
    });
  });

  describe('anti-BOLA', () => {
    it('another organization cannot read or regenerate; a RECRUITER can', async () => {
      const { interviewId } = await productInDefense();
      const other = await registerOrg(t.baseUrl, `Intruder ${randomUUID().slice(0, 6)}`);
      const otherOrg = other.session.organization.id;
      for (const org of [orgId, otherOrg]) {
        const expected = org === otherOrg ? 404 : 403;
        const base = `/v1/orgs/${org}/interviews/${interviewId}/defense`;
        expect((await other.client.get(base)).status).toBe(expected);
        expect((await other.client.get(`${base}/bank`)).status).toBe(expected);
        expect((await other.client.post(`${base}/bank/regenerate`)).status).toBe(expected);
        expect((await other.client.get(`${base}/recording`)).status).toBe(expected);
      }
      expect((await new HttpClient(t.baseUrl).get(bankUrl(interviewId))).status).toBe(401);
      // Sin ronda todavía: 404 para el dueño.
      expect((await owner.get(`/v1/orgs/${orgId}/interviews/${interviewId}/defense`)).status).toBe(
        404,
      );
      // Un id que no es UUID se rechaza antes de tocar la base (como no encontrado).
      expect((await owner.get(bankUrl('not-a-uuid'))).status).toBe(404);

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
      expect((await recruiter.get(bankUrl(interviewId))).status).toBe(200);
    });

    it('a candidate only reaches their own defense (session-bound, no ids in the URL)', async () => {
      const a = await productInDefense();
      const b = await productInDefense();
      const ticket = await json<VoiceTicketResponse>(
        await a.candidate.post('/v1/candidate/rounds/defense/ticket'),
      );
      await redeemTicket(t.baseUrl, ticket.ticket);
      // A está en sesión; B no: B no recibe nada aunque A tenga la sesión abierta.
      expect((await a.candidate.get('/v1/candidate/defense/snapshot')).status).toBe(200);
      expect((await b.candidate.get('/v1/candidate/defense/snapshot')).status).toBe(409);
      expect((await new HttpClient(t.baseUrl).get('/v1/candidate/defense/snapshot')).status).toBe(
        401,
      );
      expect((await new HttpClient(t.baseUrl).get('/v1/candidate/defense')).status).toBe(401);
    });
  });

  it('candidate status before the defense: NOT_READY', async () => {
    const { candidate } = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
    const status = defenseCandidateStatusSchema.parse(
      await json(await candidate.get('/v1/candidate/defense')),
    );
    expect(status.state).toBe('NOT_READY');
    expect((await candidate.post('/v1/candidate/rounds/defense/ticket')).status).toBe(409);
  });
});

describe('defense in local fixture mode (code, QA demo)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;

  beforeAll(async () => {
    t = await createTestApp({
      env: {
        CHALLENGE_GEN_SOURCE: 'fixture',
        GRADING_AI_SOURCE: 'fixture',
        DEFENSE_AI_SOURCE: 'fixture',
      },
    });
    const registered = await registerOrg(t.baseUrl, 'Defense Fixture Org');
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('QA: code snapshot from the delivered SHA, show_code whitelist and fixture evaluation', async () => {
    const { candidate, interviewId } = await setupRoleCandidate(t, owner, orgId, 'QA');
    await json(
      await candidate.post('/v1/candidate/challenge/github', {
        username: `qa-${randomUUID().slice(0, 8)}`,
      }),
    );
    await json(await candidate.post('/v1/candidate/challenge/start'));
    const [repo] = await sql<{ repoFullName: string }>(
      `SELECT "repoFullName" FROM "CandidateRepo" WHERE "interviewId" = $1`,
      [interviewId],
    );
    if (repo === undefined) throw new Error('no repo');
    const testFile = await readFile(resolve(DEMO, 'qa-coupons/tests/coupons.test.ts'), 'utf8');
    const lines = testFile.split('\n');
    const sha = randomSha();
    const key = repo.repoFullName.toLowerCase();
    t.github.compareFiles.set(key, [
      {
        filename: 'tests/coupons.test.ts',
        previousFilename: null,
        status: 'added',
        additions: lines.length,
        deletions: 0,
        patch: `@@ -0,0 +1,${String(lines.length)} @@\n${lines.map((l) => `+${l}`).join('\n')}`,
      },
    ]);
    t.github.fileContents.set(`${key}@${sha}:tests/coupons.test.ts`, testFile);
    await postWebhook(t.baseUrl, 'push', pushPayload(repo.repoFullName, sha));
    await json(await candidate.post('/v1/candidate/challenge/submit'));
    await t.queue.drain();
    const request = t.runner.requests
      .filter(
        (r) =>
          r.purpose === 'GRADE' &&
          r.workspace.kind === 'repo' &&
          r.workspace.fullName === repo.repoFullName,
      )
      .at(-1);
    if (request === undefined) throw new Error('no GRADE request');
    await postRunnerResult(t.baseUrl, request.runId, {
      runId: request.runId,
      outcome: 'completed',
      tests: [],
      durationMs: 1_000,
      logTail: 'ok',
      variants: (request.variants ?? []).map((v) => ({
        key: v.key,
        outcome: 'completed' as const,
        tests: [],
      })),
    });
    await t.queue.drain();
    expect(await interviewStatus(interviewId)).toBe('DEFENSE');

    const view = defenseBankViewSchema.parse(
      await json(await owner.get(`/v1/orgs/${orgId}/interviews/${interviewId}/defense/bank`)),
    );
    expect(view).toMatchObject({
      status: 'READY',
      mode: 'code',
      personaKind: 'tech_lead',
      aiCallIds: [],
    });
    expect(view.promptRef).toBe('defense-bank@1#fixture');
    expect(view.snapshot.sha).toBe(sha);
    expect(view.snapshot.files.map((f) => f.path)).toEqual(['tests/coupons.test.ts']);
    // Modo fixture: ninguna llamada de IA.
    expect(t.ai.calls.filter((c) => c.task.startsWith('defense')).length).toBe(0);

    const ticket = await json<VoiceTicketResponse>(
      await candidate.post('/v1/candidate/rounds/defense/ticket'),
    );
    const redeemed = voiceRedeemResponseSchema.parse(await redeemTicket(t.baseUrl, ticket.ticket));
    expect(redeemed.defense?.mode).toBe('code');
    expect(redeemed.defense?.files).toEqual([
      { path: 'tests/coupons.test.ts', lines: view.snapshot.files[0]?.lines },
    ]);
    const snapshot = defenseSnapshotSchema.parse(
      await json(await candidate.get('/v1/candidate/defense/snapshot')),
    );
    expect(snapshot.mode === 'code' ? snapshot.files[0]?.content : '').toBe(testFile);

    const anchor = redeemed.defense?.questions[0]?.anchor;
    if (anchor?.kind !== 'code') throw new Error('expected a code anchor');
    const res = await completeSession(
      t.baseUrl,
      redeemed.voiceSessionId,
      completeBody({
        endReason: 'candidate_finished',
        durationMs: 90_000,
        segments: [
          { speaker: 'interviewer', text: '¿Por qué este test?', startMs: 0, endMs: 2_000 },
          {
            speaker: 'candidate',
            text: 'Porque cubre el cupón vencido que era el caso más riesgoso.',
            startMs: 3_000,
            endMs: 7_000,
          },
          {
            speaker: 'candidate',
            text: 'No sé cómo se comportaría con concurrencia.',
            startMs: 8_000,
            endMs: 10_000,
          },
        ],
        highlights: [
          {
            kind: 'code',
            questionId: 'q1',
            path: anchor.path,
            startLine: anchor.startLine,
            endLine: anchor.endLine,
            atMs: 500,
          },
          {
            kind: 'code',
            questionId: 'q1',
            path: anchor.path,
            startLine: 1,
            endLine: 39,
            atMs: 600,
          },
        ],
      }),
    );
    expect(res.status).toBe(202);
    await t.queue.drain();
    const detail = defenseRoundDetailSchema.parse(
      await json(await owner.get(`/v1/orgs/${orgId}/interviews/${interviewId}/defense`)),
    );
    expect(detail.status).toBe('EVALUATED');
    expect(detail.highlights).toHaveLength(anchor.startLine === 1 && anchor.endLine >= 39 ? 2 : 1);
    expect(detail.evaluation?.promptRef).toBe('defense-eval@1#fixture');
    expect(detail.evaluation?.discardedEvidence).toBe(0);
    expect(detail.evaluation?.result.questions.some((q) => q.honestUnknown)).toBe(true);
    // F7: el informe (modo fixture) cierra la entrevista.
    expect(await interviewStatus(interviewId)).toBe('COMPLETED');
  });
});
