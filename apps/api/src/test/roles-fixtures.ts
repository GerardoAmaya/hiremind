import type {
  ChallengeDetailWithRoles,
  GeneratedProductCase,
  GeneratedQaChallenge,
  JobInput,
  RunnerRequest,
  RunnerResult,
} from '@hiremind/shared';
import {
  loadSampleAccountingCase,
  loadSampleAuditCase,
  loadSampleHrCase,
  loadSampleProductCase,
  loadSampleQaChallenge,
} from '../challenge/challenge-samples.js';
import { hiddenTestNames } from '../challenge/challenge-validation.js';
import { runSession, sampleEvaluation, setupCandidate } from './behavioral-fixtures.js';
import { postRunnerResult } from './challenge-fixtures.js';
import type { HttpClient, TestApp } from './test-app.js';

/** Vacantes de F4.5 (la categoría decide la plantilla). */
export const QA_JOB: Partial<JobInput> = { title: 'QA Engineer', category: 'QA', template: 'QA' };
export const PRODUCT_JOB: Partial<JobInput> = {
  title: 'Product Owner',
  category: 'PRODUCT',
  template: 'PRODUCT',
};

/** Vacantes de F4.5b. */
export const ACCOUNTING_JOB: Partial<JobInput> = {
  title: 'Contador Senior',
  category: 'ACCOUNTING',
  template: 'ACCOUNTING',
};
export const AUDIT_JOB: Partial<JobInput> = {
  title: 'Auditor Interno',
  category: 'AUDIT',
  template: 'AUDIT',
};
export const HR_JOB: Partial<JobInput> = {
  title: 'HR Business Partner',
  category: 'HR',
  template: 'HR',
};

export type RoleKind = 'QA' | 'PRODUCT' | 'ACCOUNTING' | 'AUDIT' | 'HR';
const ROLE_JOBS: Record<RoleKind, Partial<JobInput>> = {
  QA: QA_JOB,
  PRODUCT: PRODUCT_JOB,
  ACCOUNTING: ACCOUNTING_JOB,
  AUDIT: AUDIT_JOB,
  HR: HR_JOB,
};

/** Programa la IA falsa con la muestra de la plantilla F4.5b (la misma del modo fixture). */
export async function respondWithRoleSample(
  t: TestApp,
  kind: 'ACCOUNTING' | 'AUDIT' | 'HR',
): Promise<void> {
  if (kind === 'ACCOUNTING') {
    const sample = await loadSampleAccountingCase();
    t.ai.respond('challenge_gen_accounting', () => sample);
  } else if (kind === 'AUDIT') {
    const sample = await loadSampleAuditCase();
    t.ai.respond('challenge_gen_audit', () => sample);
  } else {
    const sample = await loadSampleHrCase();
    t.ai.respond('challenge_gen_hr', () => sample);
  }
}

/** Genera (IA falsa), valida en código y publica un reto ACCOUNTING, AUDIT o HR. */
export async function publishRoleCaseChallenge(
  t: TestApp,
  owner: HttpClient,
  orgId: string,
  jobId: string,
  kind: 'ACCOUNTING' | 'AUDIT' | 'HR',
): Promise<ChallengeDetailWithRoles> {
  await respondWithRoleSample(t, kind);
  const generated = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`);
  if (generated.status !== 202) throw new Error(`generate failed: ${String(generated.status)}`);
  await t.queue.drain();
  const published = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/publish`);
  if (published.status !== 200) {
    throw new Error(`publish failed: ${String(published.status)} ${await published.text()}`);
  }
  return (await published.json()) as ChallengeDetailWithRoles;
}

/** Muestras válidas (las mismas del modo fixture): salida "de la IA" en los tests. */
export const sampleQa = (): Promise<GeneratedQaChallenge> => loadSampleQaChallenge();
export const sampleProduct = (): Promise<GeneratedProductCase> => loadSampleProductCase();

export async function getRoleChallenge(
  client: HttpClient,
  orgId: string,
  jobId: string,
): Promise<ChallengeDetailWithRoles> {
  const res = await client.get(`/v1/orgs/${orgId}/jobs/${jobId}/challenge`);
  if (res.status !== 200) throw new Error(`get challenge failed: ${String(res.status)}`);
  return (await res.json()) as ChallengeDetailWithRoles;
}

/** Última solicitud VALIDATE_QA del reto. */
export function lastQaRequest(t: TestApp, challengeId: string): RunnerRequest {
  const request = t.runner.requests
    .filter((r) => r.challengeId === challengeId && r.purpose === 'VALIDATE_QA')
    .at(-1);
  if (request === undefined) throw new Error('No VALIDATE_QA request');
  return request;
}

/**
 * Resultado de VALIDATE_QA: la referencia pasa todo; cada variante BUG-n hace fallar el test de
 * su criterio salvo las de `undetected`; ALL_BUGS arranca salvo `allBugsStartFails`.
 */
export function qaRunnerResult(
  request: RunnerRequest,
  qa: GeneratedQaChallenge,
  options: { undetected?: string[]; allBugsStartFails?: boolean; referenceFails?: boolean } = {},
): RunnerResult {
  const names = hiddenTestNames(qa.referenceTests);
  const tests = (failing: (n: (typeof names)[number]) => boolean) =>
    names.map((n) => ({
      storyKey: n.storyKey,
      criterionKey: n.criterionKey,
      name: n.name,
      status: failing(n) ? ('failed' as const) : ('passed' as const),
      durationMs: 7,
    }));
  return {
    runId: request.runId,
    outcome: 'completed',
    tests: tests((n) => options.referenceFails === true && n === names[0]),
    durationMs: 9_000,
    logTail: 'ok',
    variants: [
      ...qa.bugs.map((bug) => ({
        key: bug.key,
        outcome: 'completed' as const,
        tests: tests(
          (n) =>
            options.undetected?.includes(bug.key) !== true &&
            n.storyKey === bug.storyKey &&
            n.criterionKey === bug.criterionKey,
        ),
      })),
      options.allBugsStartFails === true
        ? {
            key: 'ALL_BUGS',
            outcome: 'error' as const,
            errorCode: 'start_failed' as const,
            tests: [],
          }
        : { key: 'ALL_BUGS', outcome: 'completed' as const, tests: tests(() => true) },
    ],
  };
}

/** Genera (IA falsa), valida y publica un reto PRODUCT. */
export async function publishProductChallenge(
  t: TestApp,
  owner: HttpClient,
  orgId: string,
  jobId: string,
): Promise<ChallengeDetailWithRoles> {
  const sample = await sampleProduct();
  t.ai.respond('challenge_gen_product', () => sample);
  const generated = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`);
  if (generated.status !== 202) throw new Error(`generate failed: ${String(generated.status)}`);
  await t.queue.drain();
  const published = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/publish`);
  if (published.status !== 200) {
    throw new Error(`publish failed: ${String(published.status)} ${await published.text()}`);
  }
  return (await published.json()) as ChallengeDetailWithRoles;
}

/** Genera (IA falsa), valida (runner falso) y publica un reto QA. */
export async function publishQaChallenge(
  t: TestApp,
  owner: HttpClient,
  orgId: string,
  jobId: string,
): Promise<ChallengeDetailWithRoles> {
  const sample = await sampleQa();
  t.ai.respond('challenge_gen_qa', () => sample);
  const generated = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/generate`);
  if (generated.status !== 202) throw new Error(`generate failed: ${String(generated.status)}`);
  const { id } = (await generated.json()) as ChallengeDetailWithRoles;
  await t.queue.drain();
  const request = lastQaRequest(t, id);
  const res = await postRunnerResult(t.baseUrl, request.runId, qaRunnerResult(request, sample));
  if (res.status !== 202) throw new Error(`runner callback failed: ${String(res.status)}`);
  await t.queue.drain();
  const published = await owner.post(`/v1/orgs/${orgId}/jobs/${jobId}/challenge/publish`);
  if (published.status !== 200) {
    throw new Error(`publish failed: ${String(published.status)} ${await published.text()}`);
  }
  return (await published.json()) as ChallengeDetailWithRoles;
}

/**
 * Candidato con la ronda conductual terminada en una vacante de F4.5 con su reto publicado (o
 * sin publicar si `publish` es false).
 */
export async function setupRoleCandidate(
  t: TestApp,
  owner: HttpClient,
  orgId: string,
  kind: RoleKind,
  options: { publish?: boolean; job?: Partial<JobInput> } = {},
): Promise<{ interviewId: string; candidate: HttpClient; jobId: string }> {
  t.ai.respond('behavioral_eval', () => sampleEvaluation({}));
  const fixture = await setupCandidate(t, owner, orgId, {
    job: { ...ROLE_JOBS[kind], ...options.job },
  });
  const res = await owner.get(`/v1/orgs/${orgId}/interviews`);
  const { items } = (await res.json()) as { items: { id: string; jobId: string }[] };
  const jobId = items.find((i) => i.id === fixture.interviewId)?.jobId;
  if (jobId === undefined) throw new Error('interview not found');
  if (options.publish !== false) {
    if (kind === 'QA') await publishQaChallenge(t, owner, orgId, jobId);
    else if (kind === 'PRODUCT') await publishProductChallenge(t, owner, orgId, jobId);
    else await publishRoleCaseChallenge(t, owner, orgId, jobId, kind);
  }
  await runSession(t, fixture.candidate, { endReason: 'completed' });
  await t.queue.drain();
  return { interviewId: fixture.interviewId, candidate: fixture.candidate, jobId };
}
