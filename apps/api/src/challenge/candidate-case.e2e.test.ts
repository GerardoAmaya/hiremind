import {
  candidateCaseSchema,
  challengeDetailWithRolesSchema,
  signedUrlSchema,
  type AccountingCaseAnswers,
  type AuditCaseAnswers,
  type CandidateCase,
  type CaseEvidenceView,
} from '@hiremind/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryStorageService } from '../storage/storage.service.js';
import { loadSampleAccountingCase, loadSampleAuditCase } from './challenge-samples.js';
import { inspectEvidence } from './case/xlsx-evidence.js';
import { setupCandidate } from '../test/behavioral-fixtures.js';
import { getRoleChallenge, setupRoleCandidate } from '../test/roles-fixtures.js';
import { createTestApp, HttpClient, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';
import { buildZip, macroXlsx, minimalXlsx } from '../test/zip-fixtures.js';

async function sql<T extends object>(query: string, params: unknown[] = []): Promise<T[]> {
  return withPg(TEST_DB.migrationUrl, async (pg) => (await pg.query<T>(query, params)).rows);
}

async function json<T = unknown>(res: Response, status = 200): Promise<T> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body as T;
}

const put = (client: HttpClient, body: unknown) =>
  client.request('PUT', '/v1/candidate/case/draft', body);

function upload(client: HttpClient, bytes: Buffer, name = 'trabajo.xlsx'): Promise<Response> {
  const form = new FormData();
  // Copia a un Uint8Array respaldado por ArrayBuffer: los tipos de Node 26 no aceptan
  // Buffer<ArrayBufferLike> como BlobPart.
  form.append('workbook', new Blob([new Uint8Array(bytes)]), name);
  return client.upload('/v1/candidate/case/evidence', form);
}

/** Entrega de contabilidad que cumple los mínimos estrictos (no tiene que acertar). */
function accountingAnswers(): AccountingCaseAnswers {
  return {
    reconciliationItems: [{ transactionRef: 'BK-0001', kind: 'BANK_FEE', amount: 12.5 }],
    adjustingEntries: [
      { account: '6105 Comisiones bancarias', debit: 12.5, credit: 0, memo: 'Comisión' },
      { account: '1102 Banco', debit: 0, credit: 12.5, memo: 'Comisión' },
    ],
    note: 'Nota de efectivo: el saldo conciliado se explica por partidas en tránsito y ajustes de libros.',
  };
}

function auditAnswers(): AuditCaseAnswers {
  return {
    sample: {
      method: 'RANDOM',
      size: 2,
      justification: 'Muestra aleatoria simple sobre la población de facturas.',
      transactionRefs: ['FAC-0001', 'FAC-0002'],
    },
    exceptions: [{ transactionRef: 'FAC-0002', deviationType: 'DUPLICATE_PAYMENT' }],
    findings: [
      {
        condition: 'Una factura se pagó dos veces en el trimestre.',
        criteria: 'El control C-2 exige revisar duplicados antes de pagar.',
        cause: 'El ERP no bloquea facturas repetidas.',
        effect: 'Pago en exceso al proveedor.',
        recommendation: 'Activar el bloqueo de duplicados en el ERP.',
        risk: 'HIGH',
      },
    ],
  };
}

// F5: al cerrarse el reto arranca la calificación en segundo plano, que puede avanzar estos estados.
const CLOSED_INTERVIEW: unknown = expect.stringMatching(/^(GRADING|DEFENSE)$/);
const CLOSED_ROUND: unknown = expect.stringMatching(/^(COMPLETED|EVALUATING|EVALUATED)$/);

describe('CASE challenges (ACCOUNTING and AUDIT, e2e)', () => {
  let t: TestApp;
  let owner: HttpClient;
  let orgId: string;

  let storage: MemoryStorageService;
  let orgCount = 0;

  beforeAll(async () => {
    storage = new MemoryStorageService();
    t = await createTestApp({ storage });
  });

  // Una empresa por test: la generación de retos tiene cuota por empresa (10 por hora).
  beforeEach(async () => {
    orgCount += 1;
    const registered = await registerOrg(t.baseUrl, `Case Org ${String(orgCount)}`);
    owner = registered.client;
    orgId = registered.session.organization.id;
  });

  /** Bytes del objeto al que apunta una URL firmada (almacenamiento en memoria). */
  function objectAt(url: string): Buffer {
    const key = decodeURIComponent(new URL(url).pathname.slice(1));
    const object = storage.objects.get(key);
    if (object === undefined) throw new Error(`no object for ${key}`);
    return Buffer.from(object.body);
  }

  afterAll(async () => {
    await t.close();
  });

  async function started(kind: 'ACCOUNTING' | 'AUDIT' = 'ACCOUNTING') {
    const fixture = await setupRoleCandidate(t, owner, orgId, kind);
    const view = candidateCaseSchema.parse(
      await json(await fixture.candidate.post('/v1/candidate/case/start')),
    );
    const [row] = await sql<{ id: string }>(
      `SELECT id FROM "Deliverable" WHERE "interviewId" = $1`,
      [fixture.interviewId],
    );
    if (row === undefined) throw new Error('no deliverable');
    return { ...fixture, view, deliverableId: row.id };
  }

  async function expire(deliverableId: string): Promise<void> {
    await sql(
      `UPDATE "Deliverable" SET "startedAt" = now() - interval '2 hours',
         "deadlineAt" = now() - interval '1 second' WHERE id = $1`,
      [deliverableId],
    );
  }

  describe('generation and recruiter detail', () => {
    it('ACCOUNTING: the detail carries the case, the decrypted key and a signed workbook URL', async () => {
      const { jobId } = await setupRoleCandidate(t, owner, orgId, 'ACCOUNTING');
      const detail = challengeDetailWithRolesSchema.parse(
        await getRoleChallenge(owner, orgId, jobId),
      );
      expect(detail).toMatchObject({ type: 'CASE', template: 'ACCOUNTING', status: 'PUBLISHED' });
      expect(detail.audit).toBeNull();
      expect(detail.hr).toBeNull();
      const sample = await loadSampleAccountingCase();
      expect(detail.accounting?.workbookAvailable).toBe(true);
      expect(detail.accounting?.case.seededErrors).toEqual(sample.seededErrors);
      const key = detail.accounting?.key;
      if (key?.kind !== 'ACCOUNTING') throw new Error('missing accounting key');
      expect(key.reconciliationItems.map((i) => i.errorKey).sort()).toEqual(
        sample.seededErrors.map((e) => e.key).sort(),
      );
      expect(key.bankLines + key.bookLines).toBeGreaterThan(200);
      // La clave se guarda cifrada: el texto plano no aparece en la base.
      const [row] = await sql<{ caseKeyCipher: string; caseSeed: number }>(
        `SELECT "caseKeyCipher", "caseSeed" FROM "Challenge" WHERE id = $1`,
        [detail.id],
      );
      expect(row?.caseKeyCipher).not.toContain('reconciliationItems');
      expect(row?.caseSeed).toBe(key.seed);

      const signed = signedUrlSchema.parse(
        await json(await owner.get(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/workbook`)),
      );
      const signals = inspectEvidence(objectAt(signed.url), 'case.xlsx');
      expect(signals.sheetCount).toBeGreaterThanOrEqual(3);
      expect(signals.valueCells).toBeGreaterThan(400);
    });

    it('AUDIT: ledger of 300-500 rows with every seeded deviation in the key', async () => {
      const { jobId } = await setupRoleCandidate(t, owner, orgId, 'AUDIT');
      const detail = challengeDetailWithRolesSchema.parse(
        await getRoleChallenge(owner, orgId, jobId),
      );
      expect(detail).toMatchObject({ type: 'CASE', template: 'AUDIT' });
      const key = detail.audit?.key;
      if (key?.kind !== 'AUDIT') throw new Error('missing audit key');
      const sample = await loadSampleAuditCase();
      expect(key.deviations.map((d) => d.deviationKey).sort()).toEqual(
        sample.seededDeviations.map((d) => d.key).sort(),
      );
      expect(key.transactionCount).toBeGreaterThanOrEqual(300);
      expect(key.transactionCount).toBeLessThanOrEqual(500);
    });

    it('the generator retries and fails in a controlled way when the scenario is unusable', async () => {
      const sample = await loadSampleAccountingCase();
      // Sin cuenta de comisiones bancarias: la validación en código lo rechaza siempre.
      const broken = {
        ...sample,
        chartOfAccounts: sample.chartOfAccounts.map((a) =>
          a.role === 'BANK_FEES' ? { ...a, role: 'OTHER' as const } : a,
        ),
      };
      const { jobId } = await setupRoleCandidate(t, owner, orgId, 'ACCOUNTING', { publish: false });
      let calls = 0;
      t.ai.respond('challenge_gen_accounting', () => {
        calls += 1;
        return broken;
      });
      expect((await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`)).status).toBe(
        202,
      );
      await t.queue.drain();
      const detail = await getRoleChallenge(owner, orgId, jobId);
      expect(detail.status).toBe('FAILED');
      expect(calls).toBeLessThanOrEqual(3);
      expect(calls).toBeGreaterThanOrEqual(1);
      expect((await owner.get(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/workbook`)).status).toBe(
        404,
      );
    });
  });

  describe('candidate flow', () => {
    it('LOCKED and READY hide the case; start reveals it without hidden fields', async () => {
      const unpublished = await setupRoleCandidate(t, owner, orgId, 'ACCOUNTING', {
        publish: false,
      });
      expect((await unpublished.candidate.get('/v1/candidate/case')).status).toBe(404);

      const fixture = await setupRoleCandidate(t, owner, orgId, 'ACCOUNTING');
      const ready = candidateCaseSchema.parse(
        await json(await fixture.candidate.get('/v1/candidate/case')),
      );
      expect(ready).toMatchObject({
        status: 'READY',
        template: 'ACCOUNTING',
        accounting: null,
        workbookAvailable: false,
      });
      // Sin iniciar: ni Excel, ni borrador, ni evidencia, ni entrega.
      expect((await fixture.candidate.get('/v1/candidate/case/workbook')).status).toBe(409);
      expect((await put(fixture.candidate, { note: 'x' })).status).toBe(409);
      expect((await upload(fixture.candidate, minimalXlsx())).status).toBe(409);
      expect(
        (await fixture.candidate.post('/v1/candidate/case/submit', accountingAnswers())).status,
      ).toBe(409);
      const summary = await json<{ challenge: unknown }>(
        await fixture.candidate.get('/v1/candidate/interview'),
      );
      expect(summary.challenge).toMatchObject({
        status: 'READY',
        challengeType: 'CASE',
        template: 'ACCOUNTING',
      });

      const view = candidateCaseSchema.parse(
        await json(await fixture.candidate.post('/v1/candidate/case/start')),
      );
      expect(view.status).toBe('IN_PROGRESS');
      expect(view.workbookAvailable).toBe(true);
      expect(view.accounting?.chartOfAccounts.length).toBeGreaterThan(0);
      const text = JSON.stringify(view);
      for (const hidden of ['seededErrors', 'expectedInsights', 'descriptors'])
        expect(text).not.toContain(hidden);
      const signed = signedUrlSchema.parse(
        await json(await fixture.candidate.get('/v1/candidate/case/workbook')),
      );
      expect(objectAt(signed.url).length).toBeGreaterThan(0);
    });

    it('drafts are strict per template; evidence and submit close the round', async () => {
      const { candidate, interviewId, deliverableId } = await started('ACCOUNTING');
      await json(await put(candidate, { reconciliationItems: [], note: 'borrador' }));
      expect((await put(candidate, { note: 'x', extra: 1 })).status).toBe(400);
      // Un borrador de auditoría no vale en un caso de contabilidad.
      expect((await put(candidate, { exceptions: [] })).status).toBe(400);
      expect((await candidate.post('/v1/candidate/case/submit', auditAnswers())).status).toBe(400);

      const evidence = await json<CaseEvidenceView>(await upload(candidate, minimalXlsx()));
      expect(evidence.sizeBytes).toBeGreaterThan(0);
      const [first] = await sql<{ evidenceKey: string; evidenceSignals: { formulaCells: number } }>(
        `SELECT "evidenceKey", "evidenceSignals" FROM "Deliverable" WHERE id = $1`,
        [deliverableId],
      );
      expect(first?.evidenceKey).toMatch(
        new RegExp(`^orgs/${orgId}/cases/${deliverableId}/evidence-[0-9a-f-]{36}\\.xlsx$`),
      );
      expect(first?.evidenceSignals.formulaCells).toBe(2);
      // Reemplazar la evidencia cambia la llave (la anterior se borra).
      await json(await upload(candidate, minimalXlsx()));
      const [second] = await sql<{ evidenceKey: string }>(
        `SELECT "evidenceKey" FROM "Deliverable" WHERE id = $1`,
        [deliverableId],
      );
      expect(second?.evidenceKey).not.toBe(first?.evidenceKey);
      const view = await json<CandidateCase>(await candidate.get('/v1/candidate/case'));
      expect(view.evidence?.sizeBytes).toBe(evidence.sizeBytes);
      expect(view.accountingDraft).toEqual({ reconciliationItems: [], note: 'borrador' });

      const submitted = candidateCaseSchema.parse(
        await json(await candidate.post('/v1/candidate/case/submit', accountingAnswers())),
      );
      expect(submitted.status).toBe('SUBMITTED');
      const [state] = await sql<{ interview: string; round: string }>(
        `SELECT i.status AS interview, r.status AS round FROM "Interview" i
           JOIN "Round" r ON r."interviewId" = i.id AND r.type = 'CHALLENGE' WHERE i.id = $1`,
        [interviewId],
      );
      expect(state).toEqual({
        interview: CLOSED_INTERVIEW,
        round: CLOSED_ROUND,
      });
      expect((await put(candidate, { note: 'tarde' })).status).toBe(409);
      expect((await upload(candidate, minimalXlsx())).status).toBe(409);
    });

    it('AUDIT accepts the audit answers', async () => {
      const { candidate } = await started('AUDIT');
      expect((await put(candidate, { reconciliationItems: [] })).status).toBe(400);
      await json(await put(candidate, { exceptions: [] }));
      const submitted = candidateCaseSchema.parse(
        await json(await candidate.post('/v1/candidate/case/submit', auditAnswers())),
      );
      expect(submitted).toMatchObject({ status: 'SUBMITTED', template: 'AUDIT' });
      expect(submitted.auditDraft?.exceptions).toHaveLength(1);
    });
  });

  describe('evidence validation over HTTP', () => {
    it('rejects macros, renamed files, zip bombs, path traversal and oversize files', async () => {
      const { candidate, deliverableId } = await started('ACCOUNTING');
      expect((await upload(candidate, minimalXlsx(), 'trabajo.xlsm')).status).toBe(415);
      expect((await upload(candidate, macroXlsx())).status).toBe(415);
      expect((await upload(candidate, Buffer.from('%PDF-1.7 fake'.repeat(10)))).status).toBe(415);
      const bomb = minimalXlsx([
        { name: 'xl/media/bomb.bin', data: Buffer.alloc(8 * 1024 * 1024) },
      ]);
      expect((await upload(candidate, bomb)).status).toBe(415);
      expect(
        (await upload(candidate, minimalXlsx([{ name: '../../evil.xml', data: 'x' }]))).status,
      ).toBe(415);
      expect((await upload(candidate, buildZip([{ name: 'a.txt', data: 'a' }]))).status).toBe(415);
      const big = Buffer.alloc(5 * 1024 * 1024 + 10, 1);
      expect((await upload(candidate, big)).status).toBe(413);
      // Sin archivo: 400. El cuerpo de error nunca repite el contenido.
      const empty = await candidate.upload('/v1/candidate/case/evidence', new FormData());
      expect(empty.status).toBe(400);
      const [row] = await sql<{ evidenceKey: string | null }>(
        `SELECT "evidenceKey" FROM "Deliverable" WHERE id = $1`,
        [deliverableId],
      );
      expect(row?.evidenceKey).toBeNull();
    });
  });

  describe('deadline (server time)', () => {
    it('after the deadline draft, evidence and submit answer 409', async () => {
      const { candidate, deliverableId } = await started('ACCOUNTING');
      await json(await put(candidate, { note: 'antes del plazo' }));
      await expire(deliverableId);
      expect((await put(candidate, { note: 'después' })).status).toBe(409);
      expect((await upload(candidate, minimalXlsx())).status).toBe(409);
      expect((await candidate.post('/v1/candidate/case/submit', accountingAnswers())).status).toBe(
        409,
      );
      const [row] = await sql<{ content: { note: string } }>(
        `SELECT content FROM "Deliverable" WHERE id = $1`,
        [deliverableId],
      );
      expect(row?.content.note).toBe('antes del plazo');
    });

    it('the scheduled close auto-submits the last draft', async () => {
      const { candidate, deliverableId } = await started('AUDIT');
      await json(
        await put(candidate, {
          exceptions: [{ transactionRef: 'FAC-0003', deviationType: 'SPLIT_INVOICE' }],
        }),
      );
      await expire(deliverableId);
      await t.queue.fireScheduled('close_challenge');
      const [row] = await sql<{
        submittedAt: Date | null;
        autoSubmitted: boolean;
        content: unknown;
      }>(`SELECT "submittedAt", "autoSubmitted", content FROM "Deliverable" WHERE id = $1`, [
        deliverableId,
      ]);
      expect(row?.submittedAt).not.toBeNull();
      expect(row?.autoSubmitted).toBe(true);
      expect(row?.content).toEqual({
        exceptions: [{ transactionRef: 'FAC-0003', deviationType: 'SPLIT_INVOICE' }],
      });
    });

    it('GET closes an overdue case if the scheduled close was lost', async () => {
      const { candidate, deliverableId } = await started('ACCOUNTING');
      await expire(deliverableId);
      const view = await json<CandidateCase>(await candidate.get('/v1/candidate/case'));
      expect(view.status).toBe('SUBMITTED');
    });
  });

  describe('anti-BOLA', () => {
    it('candidates only reach their own case; other templates get 404; no session gets 401', async () => {
      const a = await started('ACCOUNTING');
      await json(await put(a.candidate, { note: 'Secreto de A' }));
      await json(await upload(a.candidate, minimalXlsx()));

      const other = await registerOrg(t.baseUrl, 'Other Case Org');
      const b = await setupRoleCandidate(
        t,
        other.client,
        other.session.organization.id,
        'ACCOUNTING',
      );
      const bView = await json<CandidateCase>(await b.candidate.get('/v1/candidate/case'));
      expect(bView).toMatchObject({ status: 'READY', accountingDraft: null, evidence: null });
      expect(JSON.stringify(bView)).not.toContain('Secreto de A');
      expect((await put(b.candidate, { note: 'B escribe' })).status).toBe(409);
      expect((await upload(b.candidate, minimalXlsx())).status).toBe(409);
      const [row] = await sql<{ content: { note: string } }>(
        `SELECT content FROM "Deliverable" WHERE id = $1`,
        [a.deliverableId],
      );
      expect(row?.content.note).toBe('Secreto de A');

      // Un candidato de CODE o de DELIVERABLE no tiene caso.
      const code = await setupCandidate(t, owner, orgId);
      const product = await setupRoleCandidate(t, owner, orgId, 'PRODUCT');
      for (const c of [code.candidate, product.candidate]) {
        expect((await c.get('/v1/candidate/case')).status).toBe(404);
        expect((await c.post('/v1/candidate/case/start')).status).toBe(404);
        expect((await c.get('/v1/candidate/case/workbook')).status).toBe(404);
      }
      // Y un candidato CASE no alcanza el entregable.
      expect((await a.candidate.get('/v1/candidate/deliverable')).status).toBe(404);

      for (const client of [new HttpClient(t.baseUrl), owner]) {
        expect((await client.get('/v1/candidate/case')).status).toBe(401);
        expect((await client.post('/v1/candidate/case/start')).status).toBe(401);
        expect((await client.get('/v1/candidate/case/workbook')).status).toBe(401);
        expect((await put(client, { note: 'x' })).status).toBe(401);
        expect((await upload(client, minimalXlsx())).status).toBe(401);
        expect((await client.post('/v1/candidate/case/submit', accountingAnswers())).status).toBe(
          401,
        );
      }

      // Reclutador de otra empresa: ni el detalle ni el Excel del reto de A.
      const otherOrg = other.session.organization.id;
      for (const path of [
        `/v1/orgs/${otherOrg}/jobs/${a.jobId}/challenge`,
        `/v1/orgs/${otherOrg}/jobs/${a.jobId}/challenge/workbook`,
      ]) {
        expect((await other.client.get(path)).status).toBe(404);
      }
      for (const path of [
        `/v1/orgs/${orgId}/jobs/${a.jobId}/challenge`,
        `/v1/orgs/${orgId}/jobs/${a.jobId}/challenge/workbook`,
      ]) {
        expect([403, 404]).toContain((await other.client.get(path)).status);
      }
    });
  });
});
