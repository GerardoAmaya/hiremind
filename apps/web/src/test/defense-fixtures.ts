import {
  defenseBankViewSchema,
  defenseCandidateStatusSchema,
  defenseRoundDetailSchema,
  defenseSnapshotSchema,
  type DefenseBankView,
  type DefenseCandidateStatus,
  type DefenseRoundDetail,
  type DefenseSnapshot,
} from '@hiremind/shared';
import { candidateHomeSchema, type CandidateHome } from '@/lib/api/candidate';
import { ORG, UUID } from './challenge-fixtures';

export { ORG };
export const INTERVIEW = UUID(300);
export const DEFENSE_PATH = `/orgs/${ORG}/interviews/${INTERVIEW}/defense`;

/** Texto hostil: debe verse tal cual, nunca interpretarse como HTML. */
export const HOSTILE = '<img src=x onerror="alert(1)"><script>alert(2)</script>';

export function candidateHome(extra: Record<string, unknown> = {}): CandidateHome {
  return candidateHomeSchema.parse({
    interviewId: UUID(300),
    status: 'DEFENSE',
    candidateName: 'Ada',
    organizationName: 'Acme',
    jobTitle: 'Backend engineer',
    language: 'en',
    challengeMinutes: 60,
    behavioralPersona: { name: 'Lucía', avatarUrl: null },
    consentRequired: false,
    linkExpiresAt: '2026-12-10T10:00:00.000Z',
    ...extra,
  });
}

export function defenseStatus(extra: Partial<DefenseCandidateStatus> = {}): DefenseCandidateStatus {
  return defenseCandidateStatusSchema.parse({
    state: 'READY',
    mode: 'code',
    persona: { name: 'Marta', role: 'DEFENSE', avatarUrl: null },
    personaKind: 'tech_lead',
    targetMinutes: 12,
    maxSeconds: 900,
    roundStatus: null,
    reconnectsLeft: 2,
    ...extra,
  });
}

export const ticket = {
  ticket: 't'.repeat(40),
  expiresAt: '2026-12-03T10:01:00.000Z',
  language: 'en',
  persona: { name: 'Marta', role: 'DEFENSE', avatarUrl: null },
  maxSeconds: 900,
  elapsedSeconds: 0,
};

const service = [
  "import { repo } from './repo';",
  '',
  'export async function createUser(input) {',
  '  // Valida el correo antes de guardar',
  '  return repo.insert(input);',
  '}',
].join('\n');
const repo = [
  'const users = new Map();',
  'export const repo = {',
  '  insert(user) { users.set(user.id, user); return user; },',
  '  find(id) { return users.get(id); },',
  '};',
].join('\n');

export function codeSnapshot(extraContent = ''): DefenseSnapshot {
  return defenseSnapshotSchema.parse({
    mode: 'code',
    sha: 'a'.repeat(40),
    files: [
      { path: 'src/users/service.ts', content: service + extraContent, lines: 6, truncated: false },
      { path: 'src/users/repo.ts', content: repo, lines: 5, truncated: false },
    ],
  });
}

export function evidenceSnapshot(): DefenseSnapshot {
  return defenseSnapshotSchema.parse({
    mode: 'evidence',
    items: [
      { ref: 'story-1', label: 'Story 1', text: 'As a buyer I want to save my cart.' },
      { ref: 'mvp', label: 'MVP scope', text: `Only checkout and cart. ${HOSTILE}` },
    ],
  });
}

export function bankView(extra: Partial<DefenseBankView> = {}): DefenseBankView {
  return defenseBankViewSchema.parse({
    id: UUID(400),
    interviewId: INTERVIEW,
    status: 'READY',
    mode: 'code',
    personaKind: 'tech_lead',
    attempt: 1,
    questions: [
      {
        id: 'q1',
        kind: 'decision',
        question: `Why does createUser go straight to the repository? ${HOSTILE}`,
        rationale: 'No validation layer between controller and storage.',
        keyPoints: ['Mentions input validation', 'Explains the trade-off'],
        followUps: ['What happens with a duplicated email?'],
        anchor: {
          kind: 'code',
          path: 'src/users/service.ts',
          startLine: 3,
          endLine: 6,
          quote: 'return repo.insert(input);',
          excerpt: service.split('\n').slice(2, 6).join('\n'),
        },
        status: 'selected',
        discardReason: null,
        order: 1,
      },
      {
        id: 'q2',
        kind: 'scenario',
        question: 'What if two requests insert the same user at once?',
        rationale: 'The in-memory map has no uniqueness guarantees.',
        keyPoints: ['Race condition', 'Unique constraint'],
        followUps: [],
        anchor: {
          kind: 'code',
          path: 'src/users/repo.ts',
          startLine: 1,
          endLine: 4,
          quote: 'users.set(user.id, user)',
          excerpt: repo.split('\n').slice(0, 4).join('\n'),
        },
        status: 'selected',
        discardReason: null,
        order: 2,
      },
      {
        id: 'q3',
        kind: 'missing',
        question: 'What would you add to find users by email?',
        rationale: 'Lookup only by id.',
        keyPoints: ['Index by email'],
        followUps: [],
        anchor: {
          kind: 'code',
          path: 'src/users/repo.ts',
          startLine: 4,
          endLine: 4,
          quote: 'find(id)',
          excerpt: '  find(id) { return users.get(id); },',
        },
        status: 'selected',
        discardReason: null,
        order: 3,
      },
      {
        id: 'q4',
        kind: 'decision',
        question: 'Why a Map instead of a database?',
        rationale: 'Hallucinated file.',
        keyPoints: ['Persistence'],
        followUps: [],
        anchor: {
          kind: 'code',
          path: 'src/db.ts',
          startLine: 1,
          endLine: 2,
          quote: 'new Pool()',
          excerpt: '',
        },
        status: 'discarded',
        discardReason: 'file_not_found',
        order: null,
      },
    ],
    snapshot: {
      sha: 'a'.repeat(40),
      files: [
        { path: 'src/users/service.ts', bytes: 200, lines: 6, truncated: false },
        { path: 'src/users/repo.ts', bytes: 150, lines: 5, truncated: false },
      ],
    },
    promptRef: 'defense-bank@1',
    provider: 'anthropic',
    model: 'claude-test',
    aiCallIds: [],
    discarded: 1,
    failureReason: null,
    canRegenerate: true,
    generatedAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
    ...extra,
  });
}

const dim = (score: number | null, quote: string | null, startMs = 0) => ({
  score,
  rationale: `Rationale for ${String(score)}`,
  evidence: quote ? [{ segmentIndex: 1, quote, startMs }] : [],
});

export function roundDetail(extra: Partial<DefenseRoundDetail> = {}): DefenseRoundDetail {
  return defenseRoundDetailSchema.parse({
    roundId: UUID(500),
    status: 'EVALUATED',
    startedAt: '2026-12-03T10:00:00.000Z',
    endedAt: '2026-12-03T10:12:00.000Z',
    durationMs: 720_000,
    persona: { name: 'Marta', role: 'DEFENSE', avatarUrl: null },
    personaKind: 'tech_lead',
    mode: 'code',
    language: 'en',
    sessions: [
      {
        id: UUID(600),
        endReason: 'completed',
        durationMs: 720_000,
        latencyP50Ms: 400,
        latencyP95Ms: 900,
      },
    ],
    hasRecording: false,
    transcript: [
      {
        index: 0,
        speaker: 'interviewer',
        text: 'Why straight to the repo?',
        startMs: 0,
        endMs: 4_000,
      },
      {
        index: 1,
        speaker: 'candidate',
        text: `I skipped validation ${HOSTILE}`,
        startMs: 65_000,
        endMs: 70_000,
      },
    ],
    questions: [
      {
        id: 'q1',
        order: 1,
        kind: 'decision',
        question: 'Why does createUser go straight to the repository?',
      },
      {
        id: 'q2',
        order: 2,
        kind: 'scenario',
        question: 'What if two requests insert the same user at once?',
      },
    ],
    highlights: [
      {
        kind: 'code',
        seq: 1,
        questionId: 'q2',
        path: 'src/users/repo.ts',
        startLine: 3,
        endLine: 3,
        atMs: 200_000,
      },
      {
        kind: 'code',
        seq: 0,
        questionId: 'q1',
        path: 'src/users/service.ts',
        startLine: 5,
        endLine: 5,
        atMs: 30_000,
      },
      {
        kind: 'code',
        seq: 2,
        questionId: 'q2',
        path: 'src/other.ts',
        startLine: 1,
        endLine: 2,
        atMs: 300_000,
      },
    ],
    score: 62,
    evaluation: {
      result: {
        questions: [
          {
            questionId: 'q1',
            asked: true,
            honestUnknown: false,
            keyPoints: [
              {
                index: 0,
                covered: true,
                evidence: [{ segmentIndex: 1, quote: 'I skipped validation', startMs: 65_000 }],
              },
              { index: 1, covered: false, evidence: [] },
            ],
            understanding: dim(4, `I skipped validation ${HOSTILE}`, 65_000),
            communication: dim(3, null),
            coherence: dim(null, null),
            summary: 'Knew the gap and owned it.',
          },
          {
            questionId: 'q2',
            asked: false,
            honestUnknown: true,
            keyPoints: [],
            understanding: dim(null, null),
            communication: dim(null, null),
            coherence: dim(null, null),
            summary: 'Ran out of time.',
          },
        ],
        strengths: ['Owns trade-offs'],
        concerns: ['No concurrency awareness'],
        summary: 'Solid on decisions, weak on scenarios.',
        recommendation: 'mixed',
      },
      provider: 'anthropic',
      model: 'claude-test',
      promptRef: 'defense-eval@1',
      bankPromptRef: 'defense-bank@1',
      discardedEvidence: 0,
      createdAt: '2026-12-03T10:14:00.000Z',
    },
    ...extra,
  });
}
