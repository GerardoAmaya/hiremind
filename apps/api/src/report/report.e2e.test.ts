import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AiError } from '@hiremind/ai';
import {
  candidateFeedbackViewSchema,
  dataDeletionStatusSchema,
  jobCandidateComparisonSchema,
  jobComparisonSchema,
  privacySettingsSchema,
  reportAdjustmentListSchema,
  reportViewSchema,
  voiceRedeemResponseSchema,
  type ReportView,
  type VerdictOutput,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MemoryStorageService } from '../storage/storage.service.js';
import { completeBody, completeSession, redeemTicket } from '../test/behavioral-fixtures.js';
import { setupRoleCandidate } from '../test/roles-fixtures.js';
import {
  createTestApp,
  HttpClient,
  registerOrg,
  STRONG_PASSWORD,
  type TestApp,
} from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { RetentionService } from './retention.service.js';

/**
 * F7 · Informe y cierre: puntaje determinista, veredicto en banda con evidencia verificada,
 * ajustes con historial y concurrencia optimista, PDF, comparador, resumen al candidato, "borrar
 * mis datos" y retención. Nunca llama a una IA real (modo fixture o FakeAi).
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

async function interviewStatus(interviewId: string): Promise<string | undefined> {
  const [row] = await sql<{ status: string }>(`SELECT status FROM "Interview" WHERE id = $1`, [
    interviewId,
  ]);
  return row?.status;
}

const DEFENSE_SEGMENTS = [
  {
    speaker: 'interviewer' as const,
    text: '¿Por qué priorizaste esa historia?',
    startMs: 0,
    endMs: 2_000,
  },
  {
    speaker: 'candidate' as const,
    text: 'Priorizamos pedir y pagar porque baja la fila desde el primer día.',
    startMs: 3_000,
    endMs: 7_000,
  },
  {
    speaker: 'candidate' as const,
    text: 'Mediría la conversión semanal antes de ampliar el piloto a más sedes.',
    startMs: 8_000,
    endMs: 12_000,
  },
];

function setup(env: Parameters<typeof createTestApp>[0] = {}) {
  const state = {} as {
    t: TestApp;
    owner: HttpClient;
    orgId: string;
    deliverable: unknown;
  };
  let orgCount = 0;
  beforeAll(async () => {
    state.t = await createTestApp({
      ...env,
      env: { CHALLENGE_GEN_SOURCE: 'fixture', GRADING_AI_SOURCE: 'fixture', ...env.env },
    });
    state.deliverable = JSON.parse(
      await readFile(resolve(DEMO, 'product-cafe-altura/deliverable.json'), 'utf8'),
    ) as unknown;
  });
  beforeEach(async () => {
    orgCount += 1;
    const registered = await registerOrg(state.t.baseUrl, `Report Org ${String(orgCount)}`);
    state.owner = registered.client;
    state.orgId = registered.session.organization.id;
  });
  afterAll(async () => {
    await state.t.close();
  });
  return state;
}

/** PRODUCT de punta a punta: conductual, entrega, defensa con grabación; deja todo encolado. */
async function completedProduct(
  s: { t: TestApp; owner: HttpClient; orgId: string; deliverable: unknown },
  owner = s.owner,
  orgId = s.orgId,
) {
  const { t } = s;
  const { candidate, interviewId, jobId } = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
  await json(await candidate.post('/v1/candidate/deliverable/start'));
  await json(await candidate.post('/v1/candidate/deliverable/submit', s.deliverable));
  await t.queue.drain();
  const ticket = await json<VoiceTicketResponse>(
    await candidate.post('/v1/candidate/rounds/defense/ticket'),
  );
  const redeemed = voiceRedeemResponseSchema.parse(await redeemTicket(t.baseUrl, ticket.ticket));
  await t.storage.put({
    key: redeemed.recordingKey,
    body: new Uint8Array([1, 2, 3]),
    contentType: 'audio/ogg',
  });
  const res = await completeSession(
    t.baseUrl,
    redeemed.voiceSessionId,
    completeBody({
      endReason: 'completed',
      durationMs: 90_000,
      segments: DEFENSE_SEGMENTS,
      recording: {
        key: redeemed.recordingKey,
        mimeType: 'audio/ogg',
        durationMs: 90_000,
        bytes: 3,
      },
    }),
  );
  expect(res.status).toBe(202);
  await t.queue.drain();
  return { candidate, interviewId, jobId, recordingKey: redeemed.recordingKey };
}

const reportUrl = (orgId: string, interviewId: string) =>
  `/v1/orgs/${orgId}/interviews/${interviewId}/report`;

async function getReport(client: HttpClient, orgId: string, interviewId: string) {
  return reportViewSchema.parse(await json(await client.get(reportUrl(orgId, interviewId))));
}

async function invite(t: TestApp, owner: HttpClient, orgId: string): Promise<HttpClient> {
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

describe('report (e2e, fixture mode)', () => {
  const s = setup();

  it('builds a READY report and closes the interview without calling the AI', async () => {
    const { interviewId } = await completedProduct(s);
    expect(await interviewStatus(interviewId)).toBe('COMPLETED');
    const report = await getReport(s.owner, s.orgId, interviewId);
    expect(report).toMatchObject({
      status: 'READY',
      // 1 al crearse, 2 al quedar listo.
      version: 2,
      attempt: 1,
      template: 'PRODUCT',
      promptRef: 'verdict@1#fixture',
      aiCallIds: [],
      discardedEvidence: 0,
      adjustments: 0,
      dataPurgedAt: null,
    });
    expect(report.parts.map((p) => p.key)).toEqual(['behavioral', 'tests', 'review', 'defense']);
    expect(report.score).not.toBeNull();
    expect(report.narrative?.strengths.length ?? 0).toBeGreaterThan(0);
    // El veredicto siempre dentro de la banda del puntaje.
    expect(report.verdict === null || report.allowedVerdicts.includes(report.verdict)).toBe(true);
    expect(
      s.t.ai.calls.filter(
        (c) =>
          (c.task === 'report_verdict' || c.task === 'candidate_feedback') &&
          c.organizationId === s.orgId,
      ),
    ).toHaveLength(0);
    const [audit] = await sql<{ n: string }>(
      `SELECT count(*) AS n FROM "AuditLog" WHERE action = 'report.ready' AND "organizationId" = $1`,
      [s.orgId],
    );
    expect(audit?.n).toBe('1');
  });

  it('anti-BOLA: another org, anonymous clients and candidates never reach the report', async () => {
    const { interviewId, jobId, candidate } = await completedProduct(s);
    const other = await registerOrg(s.t.baseUrl, `Intruder ${randomUUID().slice(0, 6)}`);
    const otherOrg = other.session.organization.id;
    const adjust = {
      version: 1,
      target: 'review',
      score: 50,
      reason: 'Intento de ajuste desde otra empresa.',
    };
    for (const org of [s.orgId, otherOrg]) {
      const expected = org === otherOrg ? 404 : 403;
      const base = reportUrl(org, interviewId);
      expect((await other.client.get(base)).status).toBe(expected);
      expect((await other.client.post(`${base}/adjustments`, adjust)).status).toBe(expected);
      expect((await other.client.get(`${base}/adjustments`)).status).toBe(expected);
      expect((await other.client.post(`${base}/regenerate`)).status).toBe(expected);
      expect((await other.client.get(`${base}/pdf`)).status).toBe(expected);
      expect((await other.client.get(`/v1/orgs/${org}/jobs/${jobId}/comparison`)).status).toBe(
        expected,
      );
    }
    // Otra empresa no ve ni cambia los ajustes de privacidad ajenos.
    expect((await other.client.get(`/v1/orgs/${s.orgId}/settings/privacy`)).status).toBe(403);
    expect(
      (
        await other.client.request('PUT', `/v1/orgs/${s.orgId}/settings/privacy`, {
          retentionDays: 7,
          candidateFeedback: true,
        })
      ).status,
    ).toBe(403);
    const anon = new HttpClient(s.t.baseUrl);
    expect((await anon.get(reportUrl(s.orgId, interviewId))).status).toBe(401);
    expect((await anon.get('/v1/candidate/feedback')).status).toBe(401);
    expect((await anon.post('/v1/candidate/data-deletion', { confirm: 'DELETE' })).status).toBe(
      401,
    );
    // La sesión del candidato no abre rutas del reclutador.
    expect((await candidate.get(reportUrl(s.orgId, interviewId))).status).toBe(401);
    // El reclutador no tiene sesión de candidato.
    expect((await s.owner.get('/v1/candidate/feedback')).status).toBe(401);
    expect((await s.owner.get(reportUrl(s.orgId, 'not-a-uuid'))).status).toBe(404);
    expect((await s.owner.get(reportUrl(s.orgId, randomUUID()))).status).toBe(404);
    // Nada cambió en el informe.
    expect((await getReport(s.owner, s.orgId, interviewId)).adjustments).toBe(0);
  });

  it('adjustments: history, optimistic concurrency, audit without the reason', async () => {
    const { interviewId } = await completedProduct(s);
    const before = await getReport(s.owner, s.orgId, interviewId);
    const recruiter = await invite(s.t, s.owner, s.orgId);
    const reason = 'El review penalizó un estilo que el equipo acepta.';
    const after = reportViewSchema.parse(
      await json(
        await recruiter.post(`${reportUrl(s.orgId, interviewId)}/adjustments`, {
          version: before.version,
          target: 'review',
          score: 95,
          reason,
        }),
      ),
    );
    expect(after.version).toBe(before.version + 1);
    expect(after.adjustments).toBe(1);
    const review = after.parts.find((p) => p.key === 'review');
    expect(review).toMatchObject({ score: 95, adjusted: true });
    expect(review?.computedScore).toBe(before.parts.find((p) => p.key === 'review')?.computedScore);
    expect(after.computedScore).toBe(before.computedScore);

    // Versión vieja: 409 sin cambios.
    const stale = await s.owner.post(`${reportUrl(s.orgId, interviewId)}/adjustments`, {
      version: before.version,
      target: 'defense',
      score: 10,
      reason: 'Este ajuste llega con una versión vieja.',
    });
    expect(stale.status).toBe(409);
    // Puntaje en el veredicto o motivo corto: 400.
    expect(
      (
        await s.owner.post(`${reportUrl(s.orgId, interviewId)}/adjustments`, {
          version: after.version,
          target: 'verdict',
          score: 10,
          reason: 'Mezcla puntaje y veredicto.',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await s.owner.post(`${reportUrl(s.orgId, interviewId)}/adjustments`, {
          version: after.version,
          target: 'review',
          score: 10,
          reason: 'corto',
        })
      ).status,
    ).toBe(400);

    const verdict = reportViewSchema.parse(
      await json(
        await s.owner.post(`${reportUrl(s.orgId, interviewId)}/adjustments`, {
          version: after.version,
          target: 'verdict',
          verdict: 'STRONG_NO_HIRE',
          reason: 'El panel decidió no avanzar tras revisar la defensa.',
        }),
      ),
    );
    expect(verdict).toMatchObject({
      verdict: 'STRONG_NO_HIRE',
      verdictAdjusted: true,
      needsHumanReview: false,
    });

    const history = reportAdjustmentListSchema.parse(
      await json(await s.owner.get(`${reportUrl(s.orgId, interviewId)}/adjustments`)),
    );
    expect(history.items.map((a) => [a.target, a.toScore, a.toVerdict])).toEqual([
      ['verdict', null, 'STRONG_NO_HIRE'],
      ['review', 95, null],
    ]);
    expect(history.items[1]).toMatchObject({ reason, actor: { name: 'Recruiter' } });

    const audits = await sql<{ after: Record<string, unknown> }>(
      `SELECT a."after" FROM "AuditLog" a JOIN "Report" r ON r.id::text = a."targetId"::text
       WHERE a.action = 'report.adjusted' AND r."interviewId" = $1`,
      [interviewId],
    );
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain('estilo');

    // El historial es de solo agregar: el rol de la app no puede editarlo ni borrarlo.
    await expect(
      withPg(TEST_DB.appUrl, (pg) => pg.query(`DELETE FROM "ScoreOverride"`)),
    ).rejects.toThrow(/permission denied/);

    // Regenerar conserva los ajustes humanos.
    const regen = reportViewSchema.parse(
      await json(await s.owner.post(`${reportUrl(s.orgId, interviewId)}/regenerate`), 202),
    );
    expect(regen).toMatchObject({ status: 'PENDING', attempt: 2 });
    await s.t.queue.drain();
    const rebuilt = await getReport(s.owner, s.orgId, interviewId);
    expect(rebuilt.status).toBe('READY');
    expect(rebuilt.parts.find((p) => p.key === 'review')).toMatchObject({
      score: 95,
      adjusted: true,
    });
    expect(rebuilt).toMatchObject({ verdict: 'STRONG_NO_HIRE', verdictAdjusted: true });
  });

  it('PDF: attachment with an id-only filename, no-store and extractable text', async () => {
    const { interviewId } = await completedProduct(s);
    const res = await s.owner.get(`${reportUrl(s.orgId, interviewId)}/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="hiremind-report-${interviewId}.pdf"`,
    );
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const pdf = Buffer.from(await res.arrayBuffer());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.toString('latin1')).not.toContain('/JavaScript');
  });

  it('comparison: candidates of a job sorted by score', async () => {
    const a = await completedProduct(s);
    const comparison = jobComparisonSchema.parse(
      await json(await s.owner.get(`/v1/orgs/${s.orgId}/jobs/${a.jobId}/comparison`)),
    );
    expect(comparison.jobId).toBe(a.jobId);
    expect(comparison.items.map((i) => i.interviewId)).toEqual([a.interviewId]);
    expect(comparison.items[0]).toMatchObject({
      interviewStatus: 'COMPLETED',
      reportStatus: 'READY',
    });
    expect((await s.owner.get(`/v1/orgs/${s.orgId}/jobs/${randomUUID()}/comparison`)).status).toBe(
      404,
    );
  });

  it('compare: only READY reports of the job, copied from the report, anti-BOLA', async () => {
    const a = await completedProduct(s);
    const b = await completedProduct(s);
    // Una segunda entrevista con informe en la MISMA vacante (la del fixture crea una vacante nueva).
    await sql(`UPDATE "Interview" SET "jobId" = $1 WHERE id = $2`, [a.jobId, b.interviewId]);
    // Y una tercera sin informe: no entra en la comparación.
    const pending = await setupRoleCandidate(s.t, s.owner, s.orgId, 'PRODUCT');
    await sql(`UPDATE "Interview" SET "jobId" = $1 WHERE id = $2`, [a.jobId, pending.interviewId]);
    const callsBefore = s.t.ai.calls.length;

    const url = `/v1/orgs/${s.orgId}/jobs/${a.jobId}/compare`;
    const data = jobCandidateComparisonSchema.parse(await json(await s.owner.get(url)));
    expect(data.job.id).toBe(a.jobId);
    expect(data.items.map((i) => i.interviewId).sort()).toEqual(
      [a.interviewId, b.interviewId].sort(),
    );
    // Lo mismo que el informe completo: partes, total y veredicto (nada recalculado).
    for (const item of data.items) {
      const report = await getReport(s.owner, s.orgId, item.interviewId);
      expect(item.parts).toEqual(report.parts);
      expect(item.score).toBe(report.score);
      expect(item.verdict).toBe(report.verdict);
      expect(item.strengthCount).toBe(report.narrative?.strengths.length ?? 0);
      const first = item.strengths[0];
      if (first) {
        expect(first.title).toBe(report.narrative?.strengths[0]?.title);
        expect(first.evidence[0]?.evidence).toEqual(report.narrative?.strengths[0]?.evidence[0]);
      }
    }
    // Ordenado por puntaje (desc).
    const scores = data.items.map((i) => i.score ?? -1);
    expect(scores).toEqual([...scores].sort((x, y) => y - x));
    // Sin IA: la comparación solo lee.
    expect(s.t.ai.calls.length).toBe(callsBefore);

    // RECRUITER también puede; otra empresa recibe 404 (y 403 con su propio token en la ruta ajena).
    const recruiter = await invite(s.t, s.owner, s.orgId);
    expect((await recruiter.get(url)).status).toBe(200);
    const other = await registerOrg(s.t.baseUrl, `Compare Intruder ${randomUUID().slice(0, 6)}`);
    const otherOrg = other.session.organization.id;
    expect((await other.client.get(`/v1/orgs/${otherOrg}/jobs/${a.jobId}/compare`)).status).toBe(
      404,
    );
    expect((await other.client.get(url)).status).toBe(403);
    expect((await new HttpClient(s.t.baseUrl).get(url)).status).toBe(401);
    expect((await s.owner.get(`/v1/orgs/${s.orgId}/jobs/not-a-uuid/compare`)).status).toBe(404);
    expect((await s.owner.get(`/v1/orgs/${s.orgId}/jobs/${randomUUID()}/compare`)).status).toBe(
      404,
    );
  });

  it('privacy settings: default off, only the OWNER changes them', async () => {
    const settings = privacySettingsSchema.parse(
      await json(await s.owner.get(`/v1/orgs/${s.orgId}/settings/privacy`)),
    );
    expect(settings).toEqual({ retentionDays: 90, candidateFeedback: false });
    const recruiter = await invite(s.t, s.owner, s.orgId);
    expect((await recruiter.get(`/v1/orgs/${s.orgId}/settings/privacy`)).status).toBe(200);
    const body = { retentionDays: 30, candidateFeedback: true };
    expect(
      (await recruiter.request('PUT', `/v1/orgs/${s.orgId}/settings/privacy`, body)).status,
    ).toBe(403);
    // Lista blanca: rangos y llaves extra se rechazan.
    for (const bad of [
      { retentionDays: 1, candidateFeedback: true },
      { retentionDays: 30, candidateFeedback: true, extra: 1 },
    ]) {
      expect(
        (await s.owner.request('PUT', `/v1/orgs/${s.orgId}/settings/privacy`, bad)).status,
      ).toBe(400);
    }
    expect(
      await json(await s.owner.request('PUT', `/v1/orgs/${s.orgId}/settings/privacy`, body)),
    ).toEqual(body);
  });

  it('candidate feedback: hidden when the toggle is off, friendly text when on', async () => {
    const { candidate, interviewId } = await completedProduct(s);
    const off = candidateFeedbackViewSchema.parse(
      await json(await candidate.get('/v1/candidate/feedback')),
    );
    expect(off).toEqual({ state: 'unavailable', feedback: null });
    expect((await getReport(s.owner, s.orgId, interviewId)).candidateFeedback).toMatchObject({
      enabled: false,
      status: 'none',
    });

    await json(
      await s.owner.request('PUT', `/v1/orgs/${s.orgId}/settings/privacy`, {
        retentionDays: 90,
        candidateFeedback: true,
      }),
    );
    const preparing = candidateFeedbackViewSchema.parse(
      await json(await candidate.get('/v1/candidate/feedback')),
    );
    expect(preparing.state).toBe('preparing');
    await s.t.queue.drain();
    const ready = candidateFeedbackViewSchema.parse(
      await json(await candidate.get('/v1/candidate/feedback')),
    );
    expect(ready.state).toBe('ready');
    const text = JSON.stringify([
      ready.feedback?.strengths,
      ready.feedback?.growthAreas,
      ready.feedback?.closing,
    ]);
    // Sin números, porcentajes ni veredicto.
    expect(text).not.toMatch(/\d|%|HIRE|hire|contrat/);
    expect(ready.feedback?.strengths.length ?? 0).toBeGreaterThan(0);
    // Apagar el interruptor lo oculta otra vez.
    await json(
      await s.owner.request('PUT', `/v1/orgs/${s.orgId}/settings/privacy`, {
        retentionDays: 90,
        candidateFeedback: false,
      }),
    );
    expect(
      candidateFeedbackViewSchema.parse(await json(await candidate.get('/v1/candidate/feedback')))
        .state,
    ).toBe('unavailable');
  });

  it('delete my data: purges recordings, transcripts and CV, keeps the anonymized report', async () => {
    const { candidate, interviewId, recordingKey } = await completedProduct(s);
    const storage = s.t.storage as MemoryStorageService;
    const [cand] = await sql<{ cvKey: string | null }>(
      `SELECT c."cvKey" FROM "Candidate" c JOIN "Interview" i ON i."candidateId" = c.id WHERE i.id = $1`,
      [interviewId],
    );
    const cvKey = cand?.cvKey ?? null;
    expect(cvKey).not.toBeNull();
    expect(storage.objects.has(recordingKey)).toBe(true);
    expect(
      dataDeletionStatusSchema.parse(
        await json(await candidate.get('/v1/candidate/data-deletion')),
      ),
    ).toEqual({ state: 'none', requestedAt: null, completedAt: null });

    // Confirmación obligatoria (lista blanca).
    expect((await candidate.post('/v1/candidate/data-deletion', { confirm: 'yes' })).status).toBe(
      400,
    );
    const scheduled = dataDeletionStatusSchema.parse(
      await json(await candidate.post('/v1/candidate/data-deletion', { confirm: 'DELETE' }), 202),
    );
    expect(scheduled.state).not.toBe('none');
    await s.t.queue.drain();
    const done = dataDeletionStatusSchema.parse(
      await json(await candidate.get('/v1/candidate/data-deletion')),
    );
    expect(done.state).toBe('completed');

    expect(storage.objects.has(recordingKey)).toBe(false);
    if (cvKey !== null) expect(storage.objects.has(cvKey)).toBe(false);
    const counts = await sql<{ segments: string; recordings: string }>(
      `SELECT
         (SELECT count(*) FROM "TranscriptSegment" ts JOIN "Round" r ON r.id = ts."roundId" WHERE r."interviewId" = $1) AS segments,
         (SELECT count(*) FROM "Recording" rec JOIN "Round" r ON r.id = rec."roundId" WHERE r."interviewId" = $1) AS recordings`,
      [interviewId],
    );
    expect(counts[0]).toEqual({ segments: '0', recordings: '0' });
    const [after] = await sql<{ cvKey: string | null }>(
      `SELECT c."cvKey" FROM "Candidate" c JOIN "Interview" i ON i."candidateId" = c.id WHERE i.id = $1`,
      [interviewId],
    );
    expect(after?.cvKey).toBeNull();

    const report: ReportView = await getReport(s.owner, s.orgId, interviewId);
    expect(report.status).toBe('READY');
    expect(report.dataPurgedAt).not.toBeNull();
    expect(report.score).not.toBeNull();
    expect(JSON.stringify(report.narrative)).not.toContain('baja la fila');

    const audits = await sql<{ after: Record<string, unknown> }>(
      `SELECT "after" FROM "AuditLog" WHERE action = 'interview.data_purged' AND "targetId" = $1`,
      [interviewId],
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.after.reason).toBe('candidate_request');
    expect(JSON.stringify(audits)).not.toMatch(/@example\.test|Ana Ejemplo|baja la fila/);
  });

  it('retention: purges only expired data, per org, idempotently', async () => {
    const retention = s.t.app.get(RetentionService);
    // Empresa A: retención de 7 días y una entrevista cerrada hace 10.
    const a = await completedProduct(s);
    await json(
      await s.owner.request('PUT', `/v1/orgs/${s.orgId}/settings/privacy`, {
        retentionDays: 7,
        candidateFeedback: false,
      }),
    );
    const fresh = await completedProduct(s);
    // Empresa B: retención por defecto (90) con una entrevista cerrada hace 10 días.
    const other = await registerOrg(s.t.baseUrl, `Retention B ${randomUUID().slice(0, 6)}`);
    const b = await completedProduct(s, other.client, other.session.organization.id);
    const old = new Date(Date.now() - 10 * 86_400_000);
    await sql(`UPDATE "Interview" SET "updatedAt" = $1 WHERE id = ANY($2::uuid[])`, [
      old,
      [a.interviewId, b.interviewId],
    ]);

    const first = await retention.sweep();
    expect(first.failed).toBe(0);
    const purged = await sql<{ id: string; dataPurgedAt: Date | null }>(
      `SELECT id, "dataPurgedAt" FROM "Interview" WHERE id = ANY($1::uuid[])`,
      [[a.interviewId, fresh.interviewId, b.interviewId]],
    );
    const byId = new Map(purged.map((r) => [r.id, r.dataPurgedAt]));
    expect(byId.get(a.interviewId)).not.toBeNull();
    expect(byId.get(fresh.interviewId)).toBeNull();
    expect(byId.get(b.interviewId)).toBeNull();
    const storage = s.t.storage as MemoryStorageService;
    expect(storage.objects.has(a.recordingKey)).toBe(false);
    expect(storage.objects.has(fresh.recordingKey)).toBe(true);
    expect(storage.objects.has(b.recordingKey)).toBe(true);
    const [audit] = await sql<{ after: Record<string, unknown> }>(
      `SELECT "after" FROM "AuditLog" WHERE action = 'interview.data_purged' AND "targetId" = $1`,
      [a.interviewId],
    );
    expect(audit?.after.reason).toBe('retention');

    // Idempotente: la segunda corrida no vuelve a tocar lo ya purgado.
    await retention.sweep();
    const audits = await sql<{ n: string }>(
      `SELECT count(*) AS n FROM "AuditLog" WHERE action = 'interview.data_purged' AND "targetId" = $1`,
      [a.interviewId],
    );
    expect(audits[0]?.n).toBe('1');
    // El informe sigue disponible (anonimizado).
    const report = await getReport(s.owner, s.orgId, a.interviewId);
    expect(report.dataPurgedAt).not.toBeNull();

    // La redacción de evaluaciones no cruza empresas: con A en contexto no toca filas de B.
    const [evalB] = await sql<{ id: string; result: unknown }>(
      `SELECT e.id, e.result FROM "Evaluation" e JOIN "Round" r ON r.id = e."roundId" WHERE r."interviewId" = $1 LIMIT 1`,
      [b.interviewId],
    );
    expect(evalB).toBeDefined();
    const affected = await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      await pg.query(`SELECT set_config('app.current_org', $1, true)`, [s.orgId]);
      const res = await pg.query<{ n: number }>(
        `SELECT app.redact_evaluation($1::uuid, '{}'::jsonb) AS n`,
        [evalB?.id],
      );
      await pg.query('ROLLBACK');
      return res.rows[0]?.n;
    });
    expect(affected).toBe(0);
    // Y la app sigue sin poder editar evaluaciones directamente.
    await expect(
      withPg(TEST_DB.appUrl, (pg) => pg.query(`UPDATE "Evaluation" SET "result" = '{}'::jsonb`)),
    ).rejects.toThrow(/permission denied/);
  });

  it('the retention endpoint only accepts Cloud Tasks / Scheduler callers', async () => {
    const res = await new HttpClient(s.t.baseUrl).post('/internal/v1/jobs/retention-sweep', {});
    expect([401, 403, 404]).toContain(res.status);
  });
});

describe('report (e2e, FakeAi)', () => {
  const s = setup({ env: { REPORT_AI_SOURCE: 'ai' } });

  function verdictOutput(evidence: VerdictOutput['strengths'][number]['evidence']): VerdictOutput {
    return {
      verdict: 'STRONG_HIRE',
      justification:
        'Defiende sus decisiones con métricas y conecta la prioridad con el impacto en la fila. '.repeat(
          2,
        ),
      strengths: [{ title: 'Prioriza con impacto', detail: 'Explica el porqué.', evidence }],
      concerns: [
        {
          title: 'Inventado',
          detail: 'No existe.',
          evidence: [{ kind: 'defense_quote', segmentIndex: 99, quote: 'usamos kafka' }],
        },
      ],
    };
  }

  beforeEach(() => {
    s.t.ai.respond('report_verdict', () =>
      verdictOutput([
        { kind: 'defense_quote', segmentIndex: 1, quote: 'baja la fila desde el primer día' },
        { kind: 'defense_quote', segmentIndex: 2, quote: 'Mediría la conversión semanal' },
        { kind: 'defense_quote', segmentIndex: 1, quote: 'baja la fila' },
        { kind: 'defense_quote', segmentIndex: 2, quote: 'algo que nunca dijo' },
      ]),
    );
  });

  it('discards invented evidence, flags insufficient evidence and keeps the verdict in band', async () => {
    const { interviewId } = await completedProduct(s);
    const report = await getReport(s.owner, s.orgId, interviewId);
    expect(report.status).toBe('READY');
    expect(report.promptRef).toBe('verdict@1');
    expect(report.aiCallIds).toHaveLength(1);
    // duplicado + cita inventada + segmento inexistente.
    expect(report.discardedEvidence).toBe(3);
    expect(report.narrative?.concerns).toEqual([]);
    expect(report.narrative?.strengths[0]?.evidence.map((e) => e.startMs)).toEqual([3_000, 8_000]);
    // Solo 2 enlaces verificados (< 3): pide revisión humana.
    expect(report.reviewReasons).toContain('insufficient_evidence');
    expect(report.needsHumanReview).toBe(true);
    if (report.score !== null && report.aiVerdict !== null) {
      expect(report.allowedVerdicts).toContain(report.aiVerdict);
      expect(report.verdictClamped).toBe(report.aiVerdict !== 'STRONG_HIRE');
    }
    expect(await interviewStatus(interviewId)).toBe('COMPLETED');
  });

  it('AI unavailable: READY without narrative, controlled error, human review', async () => {
    s.t.ai.respond('report_verdict', () => {
      throw new AiError('budget_exceeded', 'Monthly budget reached');
    });
    const { interviewId } = await completedProduct(s);
    const report = await getReport(s.owner, s.orgId, interviewId);
    expect(report).toMatchObject({
      status: 'READY',
      narrative: null,
      narrativeError: 'budget_exceeded',
      aiVerdict: null,
      verdict: null,
      needsHumanReview: true,
    });
    expect(report.reviewReasons).toContain('ai_unavailable');
    expect(report.score).not.toBeNull();
    expect(await interviewStatus(interviewId)).toBe('COMPLETED');
  });
});
