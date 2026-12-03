import { randomUUID } from 'node:crypto';
import type { Candidate, Interview, Job, JobInput } from '@hiremind/shared';
import { tinyPdf } from './fake-ai.js';
import type { HttpClient } from './test-app.js';

/** Personas globales sembradas por la migración hiring_rls. */
export const GLOBAL_PERSONAS = {
  behavioralEs: '00000000-0000-7000-8000-00000000f201',
  behavioralEn: '00000000-0000-7000-8000-00000000f202',
  defenseEs: '00000000-0000-7000-8000-00000000f203',
  defenseEn: '00000000-0000-7000-8000-00000000f204',
} as const;

export function jobInput(overrides: Partial<JobInput> = {}): Record<string, unknown> {
  return {
    title: 'Backend Engineer',
    description: 'Build and maintain REST APIs with NestJS and PostgreSQL for our platform.',
    level: 'MID',
    stack: ['TypeScript', 'NestJS', 'PostgreSQL'],
    language: 'es',
    template: 'API',
    behavioralPersonaId: GLOBAL_PERSONAS.behavioralEs,
    defensePersonaId: GLOBAL_PERSONAS.defenseEs,
    status: 'OPEN',
    ...overrides,
  };
}

async function expectStatus(res: Response, status: number): Promise<unknown> {
  const body: unknown = await res.json();
  if (res.status !== status) {
    throw new Error(
      `expected ${String(status)}, got ${String(res.status)}: ${JSON.stringify(body)}`,
    );
  }
  return body;
}

export async function createJob(
  client: HttpClient,
  orgId: string,
  overrides: Partial<JobInput> = {},
): Promise<Job> {
  return (await expectStatus(
    await client.post(`/v1/orgs/${orgId}/jobs`, jobInput(overrides)),
    201,
  )) as Job;
}

export function cvForm(
  fields: Record<string, string>,
  file: { bytes: Uint8Array; type?: string; name?: string } | null = { bytes: tinyPdf() },
): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (file !== null) {
    form.append(
      'cv',
      new Blob([Buffer.from(file.bytes)], { type: file.type ?? 'application/pdf' }),
      file.name ?? 'cv.pdf',
    );
  }
  return form;
}

export function candidateEmail(): string {
  return `candidate-${randomUUID()}@example.test`;
}

export async function createCandidate(
  client: HttpClient,
  orgId: string,
  fields: { name?: string; email?: string } = {},
): Promise<Candidate> {
  const form = cvForm({
    name: fields.name ?? 'Ana Ejemplo',
    email: fields.email ?? candidateEmail(),
  });
  return (await expectStatus(
    await client.upload(`/v1/orgs/${orgId}/candidates`, form),
    201,
  )) as Candidate;
}

export async function createInterview(
  client: HttpClient,
  orgId: string,
  jobId: string,
  candidateId: string,
): Promise<Interview> {
  return (await expectStatus(
    await client.post(`/v1/orgs/${orgId}/interviews`, { jobId, candidateId }),
    201,
  )) as Interview;
}

/** Token del magic link `${WEB_BASE_URL}/i/<token>`. */
export function tokenFromLink(link: string | undefined): string {
  const match = /\/i\/([A-Za-z0-9_-]+)$/.exec(link ?? '');
  if (match?.[1] === undefined) throw new Error('No magic link');
  return match[1];
}
