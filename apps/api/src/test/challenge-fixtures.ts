import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  CANDIDATE_DELIVERY_BRANCH,
  INTERNAL_SIGNATURE_HEADER,
  type ChallengeDetail,
  type GeneratedChallenge,
  type RunnerRequest,
  type RunnerResult,
} from '@hiremind/shared';
import { signBody } from '@hiremind/shared/node';
import { hiddenTestNames } from '../challenge/challenge-validation.js';
import { runSession, sampleEvaluation, setupCandidate } from './behavioral-fixtures.js';
import { createJob } from './hiring-fixtures.js';
import { HttpClient, TEST_RUNNER_SECRET, TEST_WEBHOOK_SECRET, type TestApp } from './test-app.js';

const TEST_FILE_1 = `import { describe, it } from 'vitest';
import assert from 'node:assert/strict';

const BASE = process.env.CHALLENGE_BASE_URL;

describe('HU-1 tasks', () => {
  it('[HU-1][AC-1] creates a task', async () => {
    const res = await fetch(\`\${BASE}/tasks\`, { method: 'POST', body: '{"title":"a"}' });
    assert.equal(res.status, 201);
  });
  it('[HU-1][AC-2] rejects an empty title', async () => {
    const res = await fetch(\`\${BASE}/tasks\`, { method: 'POST', body: '{}' });
    assert.equal(res.status, 400);
  });
});
`;

const TEST_FILE_2 = `import { describe, it } from 'vitest';
import assert from 'node:assert';

describe('HU-2 and HU-3', () => {
  it('[HU-2][AC-1] lists tasks', async () => {
    const res = await fetch(process.env.CHALLENGE_BASE_URL + '/tasks');
    assert.equal(res.status, 200);
  });
  it("[HU-3][AC-1] filters by status", async () => {
    const res = await fetch(process.env.CHALLENGE_BASE_URL + '/tasks?status=done');
    assert.equal(res.status, 200);
  });
});
`;

/** Reto generado válido (cumple Zod y las reglas semánticas). */
export function sampleGeneratedChallenge(): GeneratedChallenge {
  return {
    title: 'Task tracker API',
    businessContext:
      'A small team needs an API to track its daily tasks, mark them done and filter them by status.',
    stories: [
      {
        key: 'HU-1',
        title: 'Create tasks',
        narrative: 'As a team member I want to create tasks so I can track my work.',
        difficulty: 'EASY',
        criteria: [
          { key: 'AC-1', given: 'a valid title', when: 'I create a task', then: 'I get 201' },
          { key: 'AC-2', given: 'an empty title', when: 'I create a task', then: 'I get 400' },
        ],
      },
      {
        key: 'HU-2',
        title: 'List tasks',
        narrative: 'As a team member I want to list tasks so I can see pending work.',
        difficulty: 'MEDIUM',
        criteria: [{ key: 'AC-1', given: 'tasks exist', when: 'I list', then: 'I get 200' }],
      },
      {
        key: 'HU-3',
        title: 'Filter tasks',
        narrative: 'As a lead I want to filter tasks by status to review progress.',
        difficulty: 'OPEN',
        criteria: [{ key: 'AC-1', given: 'done tasks', when: 'I filter', then: 'I get them' }],
      },
    ],
    contract: [
      {
        method: 'POST',
        path: '/tasks',
        summary: 'Create a task',
        storyKeys: ['HU-1'],
        responses: [
          { status: 201, description: 'Created' },
          { status: 400, description: 'Invalid title' },
        ],
      },
      {
        method: 'GET',
        path: '/tasks',
        summary: 'List and filter tasks',
        storyKeys: ['HU-2', 'HU-3'],
        responses: [{ status: 200, description: 'Tasks' }],
      },
    ],
    hiddenTests: [
      { path: 'hu-1.test.ts', content: TEST_FILE_1 },
      { path: 'hu-2-3.test.ts', content: TEST_FILE_2 },
    ],
    referenceSolution: [
      { path: 'src/server.ts', content: 'export const REFERENCE_SERVER_MARKER = 1;\n' },
      { path: 'src/routes/tasks.ts', content: 'export const tasks: unknown[] = [];\n' },
    ],
  };
}

export const SAMPLE_TEST_CODE_MARKER = 'assert.equal(res.status, 201)';
export const SAMPLE_REFERENCE_MARKER = 'REFERENCE_SERVER_MARKER';

/** Resultado del runner según lo que debería pasar con cada corrida. */
export function runnerResult(
  request: RunnerRequest,
  mode: 'all_pass' | 'all_fail' | 'one_fails' | 'one_passes' | 'error',
  challenge: GeneratedChallenge = sampleGeneratedChallenge(),
): RunnerResult {
  const names = hiddenTestNames(challenge.hiddenTests);
  return {
    runId: request.runId,
    outcome: mode === 'error' ? 'error' : 'completed',
    ...(mode === 'error' ? { errorCode: 'start_failed' as const } : {}),
    tests:
      mode === 'error'
        ? []
        : names.map((n, i) => ({
            storyKey: n.storyKey,
            criterionKey: n.criterionKey,
            name: n.name,
            status:
              mode === 'all_pass' ||
              (mode === 'one_fails' && i > 0) ||
              (mode === 'one_passes' && i === 0)
                ? ('passed' as const)
                : ('failed' as const),
            durationMs: 12,
            ...(mode === 'one_fails' && i === 0 ? { message: 'expected 201, got 500' } : {}),
          })),
    durationMs: 3_000,
    logTail: mode === 'error' ? 'server did not start' : 'ok',
  };
}

/** POST firmado del runner al callback. */
export function postRunnerResult(
  baseUrl: string,
  runId: string,
  body: unknown,
  options: { secret?: string; signature?: string | null } = {},
): Promise<Response> {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const signature =
    options.signature === undefined
      ? signBody(options.secret ?? TEST_RUNNER_SECRET, raw)
      : options.signature;
  if (signature !== null) headers[INTERNAL_SIGNATURE_HEADER] = signature;
  return fetch(`${baseUrl}/internal/v1/runner/runs/${runId}/result`, {
    method: 'POST',
    headers,
    body: raw,
  });
}

/** Solicitudes del runner de la última generación (referencia, plantilla). */
export function lastRunnerRequests(
  t: TestApp,
  challengeId?: string,
): {
  reference: RunnerRequest;
  template: RunnerRequest;
} {
  const relevant = t.runner.requests.filter(
    (r) => challengeId === undefined || r.challengeId === challengeId,
  );
  const reference = relevant.filter((r) => r.purpose === 'VALIDATE_REFERENCE').at(-1);
  const template = relevant.filter((r) => r.purpose === 'VALIDATE_TEMPLATE').at(-1);
  if (reference === undefined || template === undefined) throw new Error('No runner requests');
  return { reference, template };
}

export async function getChallenge(
  client: HttpClient,
  orgId: string,
  jobId: string,
): Promise<ChallengeDetail> {
  const res = await client.get(`/v1/orgs/${orgId}/jobs/${jobId}/challenge`);
  if (res.status !== 200) throw new Error(`get challenge failed: ${String(res.status)}`);
  return (await res.json()) as ChallengeDetail;
}

/** Genera, valida (runner falso) y publica el reto de una vacante. */
export async function publishChallenge(
  t: TestApp,
  owner: HttpClient,
  orgId: string,
  jobId: string,
): Promise<ChallengeDetail> {
  t.ai.respond('challenge_gen', () => sampleGeneratedChallenge());
  const generated = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`);
  if (generated.status !== 202) {
    throw new Error(`generate failed: ${String(generated.status)} ${await generated.text()}`);
  }
  const { id } = (await generated.json()) as ChallengeDetail;
  await t.queue.drain();
  const runs = lastRunnerRequests(t, id);
  for (const [request, mode] of [
    [runs.reference, 'all_pass'],
    [runs.template, 'all_fail'],
  ] as const) {
    const res = await postRunnerResult(t.baseUrl, request.runId, runnerResult(request, mode));
    if (res.status !== 202) throw new Error(`runner callback failed: ${String(res.status)}`);
  }
  await t.queue.drain();
  const published = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/publish`);
  if (published.status !== 200) {
    throw new Error(`publish failed: ${String(published.status)} ${await published.text()}`);
  }
  return (await published.json()) as ChallengeDetail;
}

export interface ChallengeCandidate {
  interviewId: string;
  candidate: HttpClient;
}

/**
 * Candidato con la ronda conductual terminada en una vacante con reto publicado (el flujo real
 * de punta a punta, con IA y runner falsos).
 */
export async function setupChallengeCandidate(
  t: TestApp,
  owner: HttpClient,
  orgId: string,
  options: { publish?: boolean } = {},
): Promise<ChallengeCandidate & { jobId: string }> {
  t.ai.respond('behavioral_eval', () => sampleEvaluation({}));
  const fixture = await setupCandidate(t, owner, orgId);
  const jobId = await jobIdOf(owner, orgId, fixture.interviewId);
  if (options.publish !== false) await publishChallenge(t, owner, orgId, jobId);
  await runSession(t, fixture.candidate, { endReason: 'completed' });
  await t.queue.drain();
  return { interviewId: fixture.interviewId, candidate: fixture.candidate, jobId };
}

/** Vacante de una entrevista (desde la lista del reclutador). */
export async function jobIdOf(
  owner: HttpClient,
  orgId: string,
  interviewId: string,
): Promise<string> {
  const res = await owner.get(`/v1/orgs/${orgId}/interviews`);
  const { items } = (await res.json()) as { items: { id: string; jobId: string }[] };
  const found = items.find((i) => i.id === interviewId);
  if (found === undefined) throw new Error('interview not found');
  return found.jobId;
}

/** Vacante sin reto todavía (para anti-BOLA y estados). */
export function createChallengeJob(owner: HttpClient, orgId: string) {
  return createJob(owner, orgId, { title: 'Platform Engineer' });
}

export function randomSha(): string {
  return randomBytes(20).toString('hex');
}

/** Webhook de GitHub firmado (o no) con el secreto de prueba. */
export function postWebhook(
  baseUrl: string,
  event: string,
  body: unknown,
  options: { delivery?: string; secret?: string | null; signature?: string } = {},
): Promise<Response> {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-github-event': event,
    'x-github-delivery': options.delivery ?? randomUUID(),
  };
  const secret = options.secret === undefined ? TEST_WEBHOOK_SECRET : options.secret;
  if (options.signature !== undefined) headers['x-hub-signature-256'] = options.signature;
  else if (secret !== null) {
    headers['x-hub-signature-256'] =
      `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  }
  return fetch(`${baseUrl}/v1/webhooks/github`, { method: 'POST', headers, body: raw });
}

export function pushPayload(
  repoFullName: string,
  sha: string,
  options: { ref?: string; commitDate?: string; commits?: number } = {},
) {
  return {
    // Repos nuevos: solo cuenta la rama de entrega (`solution`); `main` se ignora.
    ref: options.ref ?? `refs/heads/${CANDIDATE_DELIVERY_BRANCH}`,
    before: '0'.repeat(40),
    after: sha,
    repository: { full_name: repoFullName, default_branch: 'main', private: true },
    pusher: { name: 'candidate' },
    commits: Array.from({ length: options.commits ?? 1 }, (_, i) => ({
      id: sha,
      message: `commit ${String(i)}`,
      // La fecha del commit es falsificable: el servidor la ignora.
      timestamp: options.commitDate ?? '2000-01-01T00:00:00Z',
    })),
  };
}
