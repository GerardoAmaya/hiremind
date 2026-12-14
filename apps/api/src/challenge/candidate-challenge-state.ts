import type {
  CandidateChallengeSummary,
  ChallengeStatus,
  InterviewStatus,
  RoundStatus,
} from '@hiremind/shared';
import type { Tx } from '../db/db.service.js';

/** La ronda conductual terminó (con o sin evaluación): se puede pasar al reto. */
export const BEHAVIORAL_DONE: readonly RoundStatus[] = [
  'COMPLETED',
  'EVALUATING',
  'EVALUATED',
  'FAILED',
];

export type CandidateChallengeStatus = CandidateChallengeSummary['status'];

export interface CandidateRepoState {
  startedAt: Date | null;
  deadlineAt: Date | null;
  submittedAt: Date | null;
  writeRevokedAt: Date | null;
}

/** Estado del reto que ve el candidato (LOCKED, READY, IN_PROGRESS o SUBMITTED). */
export function candidateChallengeStatus(input: {
  challengeStatus: ChallengeStatus;
  behavioralStatus: RoundStatus | null;
  interviewStatus: InterviewStatus;
  repo: CandidateRepoState | null;
}): CandidateChallengeStatus {
  const { repo } = input;
  if (repo?.submittedAt != null || repo?.writeRevokedAt != null) return 'SUBMITTED';
  if (repo?.startedAt != null) return 'IN_PROGRESS';
  const ready =
    input.challengeStatus === 'PUBLISHED' &&
    input.behavioralStatus !== null &&
    BEHAVIORAL_DONE.includes(input.behavioralStatus) &&
    input.interviewStatus === 'BEHAVIORAL';
  return ready ? 'READY' : 'LOCKED';
}

/**
 * Cuándo deja de contar un push: el plazo, o antes si el candidato entregó o ya no tiene escritura.
 */
export function pushCutoff(repo: CandidateRepoState): Date | null {
  const candidates = [repo.deadlineAt, repo.submittedAt, repo.writeRevokedAt].filter(
    (d): d is Date => d !== null,
  );
  if (candidates.length === 0) return null;
  return new Date(Math.min(...candidates.map((d) => d.getTime())));
}

/** Resumen para GET /v1/candidate/interview (null si la vacante no tiene reto). */
export async function challengeSummary(
  tx: Tx,
  interviewId: string,
): Promise<CandidateChallengeSummary | null> {
  const interview = await tx.interview.findUniqueOrThrow({
    where: { id: interviewId },
    select: {
      status: true,
      job: {
        select: {
          evaluationMode: true,
          challenge: { select: { status: true, type: true, template: true } },
        },
      },
    },
  });
  const challenge = interview.job.challenge;
  // Modo TECHNICAL_INTERVIEW: sin reto para el candidato.
  if (challenge === null || interview.job.evaluationMode !== 'CHALLENGE') return null;
  // CODE: el estado sale del repo; DELIVERABLE (F4.5) y CASE (F4.5b): de la fila Deliverable.
  const [behavioral, repo, deliverable] = await Promise.all([
    tx.round.findUnique({
      where: { interviewId_type: { interviewId, type: 'BEHAVIORAL' } },
      select: { status: true },
    }),
    challenge.type === 'CODE'
      ? tx.candidateRepo.findUnique({
          where: { interviewId },
          select: { startedAt: true, deadlineAt: true, submittedAt: true, writeRevokedAt: true },
        })
      : null,
    challenge.type !== 'CODE'
      ? tx.deliverable.findUnique({
          where: { interviewId },
          select: { startedAt: true, deadlineAt: true, submittedAt: true },
        })
      : null,
  ]);
  const state: CandidateRepoState | null =
    deliverable === null ? repo : { ...deliverable, writeRevokedAt: null };
  return {
    status: candidateChallengeStatus({
      challengeStatus: challenge.status,
      behavioralStatus: behavioral?.status ?? null,
      interviewStatus: interview.status,
      repo: state,
    }),
    deadlineAt: state?.deadlineAt?.toISOString() ?? null,
    challengeType: challenge.type,
    template: challenge.template,
  };
}

/**
 * Rama que cuenta como entrega: la rama de entrega de los repos nuevos (`solution`, nunca `main`)
 * o, en los repos anteriores a ese cambio, la rama por defecto.
 */
export function deliveryRef(repo: {
  deliveryBranch: string | null;
  defaultBranch: string | null;
}): string {
  return `refs/heads/${repo.deliveryBranch ?? repo.defaultBranch ?? 'main'}`;
}
