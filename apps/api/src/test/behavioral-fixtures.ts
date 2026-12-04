import {
  INTERNAL_SIGNATURE_HEADER,
  type BehavioralEvaluation,
  type JobInput,
  type VoiceCompleteRequest,
  type VoiceRedeemResponse,
  type VoiceTicketResponse,
} from '@hiremind/shared';
import { signInternalBody } from '../internal/internal-signature.js';
import { createCandidate, createInterview, createJob, tokenFromLink } from './hiring-fixtures.js';
import { HttpClient, TEST_INTERNAL_SECRET, type TestApp } from './test-app.js';

/** Llamada del gateway de voz: sin Origin ni cookies, con la firma HMAC del cuerpo crudo. */
export async function gatewayPost(
  baseUrl: string,
  path: string,
  body: unknown,
  options: { signature?: string | null; signedBody?: string; secret?: string } = {},
): Promise<Response> {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const signature =
    options.signature === undefined
      ? signInternalBody(options.secret ?? TEST_INTERNAL_SECRET, options.signedBody ?? raw)
      : options.signature;
  if (signature !== null) headers[INTERNAL_SIGNATURE_HEADER] = signature;
  return fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: raw });
}

export interface CandidateFixture {
  interviewId: string;
  candidateId: string;
  /** Cliente del candidato con la cookie hm_cs. */
  candidate: HttpClient;
}

/** Vacante + candidato + entrevista; el candidato entra por el magic link y (opcional) consiente. */
export async function setupCandidate(
  t: TestApp,
  owner: HttpClient,
  orgId: string,
  options: { consent?: boolean; name?: string; job?: Partial<JobInput> } = {},
): Promise<CandidateFixture> {
  const job = await createJob(owner, orgId, { title: 'Backend Engineer', ...options.job });
  const created = await createCandidate(owner, orgId, { name: options.name ?? 'Ana Ejemplo' });
  // El perfil del CV se extrae en segundo plano: se espera para que el prompt lo use.
  await t.queue.drain();
  const interview = await createInterview(owner, orgId, job.id, created.id);
  const candidate = new HttpClient(t.baseUrl);
  const entered = await candidate.post('/v1/candidate/sessions', {
    token: tokenFromLink(interview.devOnlyMagicLink),
  });
  if (entered.status !== 200) throw new Error(`enter failed: ${String(entered.status)}`);
  if (options.consent !== false) {
    const consented = await candidate.post('/v1/candidate/consent', {
      accepted: true,
      consentVersion: '2026-12',
    });
    if (consented.status !== 200) throw new Error(`consent failed: ${String(consented.status)}`);
  }
  return { interviewId: interview.id, candidateId: created.id, candidate };
}

export async function requestTicket(candidate: HttpClient): Promise<VoiceTicketResponse> {
  const res = await candidate.post('/v1/candidate/rounds/behavioral/ticket');
  if (res.status !== 200) {
    throw new Error(`ticket failed: ${String(res.status)} ${await res.text()}`);
  }
  return (await res.json()) as VoiceTicketResponse;
}

export async function redeemTicket(baseUrl: string, ticket: string): Promise<VoiceRedeemResponse> {
  const res = await gatewayPost(baseUrl, '/internal/v1/voice/redeem', { ticket });
  if (res.status !== 200) {
    throw new Error(`redeem failed: ${String(res.status)} ${await res.text()}`);
  }
  return (await res.json()) as VoiceRedeemResponse;
}

export function completeBody(overrides: Partial<VoiceCompleteRequest> = {}): VoiceCompleteRequest {
  return {
    endReason: 'completed',
    durationMs: 60_000,
    provider: 'gemini-live',
    model: 'gemini-test-live',
    latency: { p50Ms: 800, p95Ms: 1200, samples: 6 },
    segments: [],
    recording: null,
    ...overrides,
  };
}

export function completeSession(
  baseUrl: string,
  voiceSessionId: string,
  body: VoiceCompleteRequest,
): Promise<Response> {
  return gatewayPost(baseUrl, `/internal/v1/voice/sessions/${voiceSessionId}/complete`, body);
}

/** Un ciclo completo ticket -> canje -> cierre. */
export async function runSession(
  t: TestApp,
  candidate: HttpClient,
  body: Partial<VoiceCompleteRequest> = {},
  withRecording = false,
): Promise<VoiceRedeemResponse> {
  const { ticket } = await requestTicket(candidate);
  const redeemed = await redeemTicket(t.baseUrl, ticket);
  const res = await completeSession(
    t.baseUrl,
    redeemed.voiceSessionId,
    completeBody({
      ...body,
      ...(withRecording
        ? {
            recording: {
              key: redeemed.recordingKey,
              mimeType: 'audio/ogg',
              durationMs: body.durationMs ?? 60_000,
              bytes: 1234,
            },
          }
        : {}),
    }),
  );
  if (res.status !== 202) throw new Error(`complete failed: ${String(res.status)}`);
  return redeemed;
}

/** Evaluación de prueba con una cita válida por competencia indicada y el resto sin evidencia. */
export function sampleEvaluation(
  evidence: Partial<
    Record<
      BehavioralEvaluation['competencies'][number]['key'],
      { index: number; quote: string; score: number }
    >
  >,
): BehavioralEvaluation {
  const keys = [
    'communication',
    'ownership',
    'collaboration',
    'problem_solving',
    'adaptability',
  ] as const;
  return {
    competencies: keys.map((key) => {
      const item = evidence[key];
      return {
        key,
        score: item?.score ?? 3,
        rationale: 'Fictional rationale.',
        evidence: item === undefined ? [] : [{ segmentIndex: item.index, quote: item.quote }],
      };
    }),
    stories: [],
    strengths: ['Clear examples'],
    concerns: [],
    summary: 'Fictional summary.',
    recommendation: 'yes',
  };
}
