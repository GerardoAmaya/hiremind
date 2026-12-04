import type { UserStory } from '@hiremind/shared';
import type { CandidateChallenge, ChallengeDetail } from '@/lib/api/challenge';

export const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ORG = UUID(100);
export const JOB = UUID(200);

const story = (n: 1 | 2 | 3, difficulty: UserStory['difficulty']): UserStory => ({
  key: `HU-${n}`,
  title: `Story number ${n}`,
  narrative: `As a shop owner I want feature ${n} so that customers are happy.`,
  difficulty,
  criteria: [
    {
      key: 'AC-1',
      given: `an empty catalog ${n}`,
      when: `I create product ${n}`,
      then: `the API answers 201 for ${n}`,
    },
  ],
});

export const stories: UserStory[] = [story(1, 'EASY'), story(2, 'MEDIUM'), story(3, 'OPEN')];

export const contract: ChallengeDetail['contract'] = [
  {
    method: 'POST',
    path: '/products',
    summary: 'Creates a product',
    storyKeys: ['HU-1'],
    responses: [
      { status: 201, description: 'Created' },
      { status: 422, description: 'Invalid body' },
    ],
  },
  {
    method: 'GET',
    path: '/products/{id}',
    summary: 'Reads a product',
    storyKeys: ['HU-2'],
    responses: [{ status: 200, description: 'OK' }],
  },
];

export function challengeDetail(overrides: Partial<ChallengeDetail> = {}): ChallengeDetail {
  return {
    id: UUID(1),
    jobId: JOB,
    type: 'CODE',
    template: 'API',
    status: 'READY_FOR_REVIEW',
    attempt: 1,
    title: 'Inventory API',
    businessContext:
      'A small hardware store needs an inventory API to stop overselling products online.',
    stories,
    contract,
    hiddenTestNames: [
      { storyKey: 'HU-2', criterionKey: 'AC-1', name: '[HU-2][AC-1] reads a product by id' },
      { storyKey: 'HU-1', criterionKey: 'AC-1', name: '[HU-1][AC-1] creates a product' },
      { storyKey: 'HU-1', criterionKey: 'AC-1', name: '[HU-1][AC-1] rejects an invalid body' },
    ],
    validation: [
      {
        purpose: 'VALIDATE_REFERENCE',
        outcome: 'completed',
        passed: 3,
        failed: 0,
        ok: true,
        logTail: '✓ creates a product\n✓ reads a product by id',
        finishedAt: '2026-12-03T10:05:00.000Z',
      },
      {
        purpose: 'VALIDATE_TEMPLATE',
        outcome: 'completed',
        passed: 0,
        failed: 3,
        ok: true,
        logTail: '✗ creates a product',
        finishedAt: '2026-12-03T10:06:00.000Z',
      },
    ],
    failureReason: null,
    promptVersion: 'challenge-gen@1',
    publishedAt: null,
    updatedAt: '2026-12-03T10:06:00.000Z',
    qa: null,
    product: null,
    accounting: null,
    audit: null,
    hr: null,
    ...overrides,
  };
}

export function candidateChallenge(
  overrides: Partial<CandidateChallenge> = {},
): CandidateChallenge {
  return {
    status: 'READY',
    language: 'en',
    durationMinutes: 60,
    aiAllowed: false,
    title: null,
    businessContext: null,
    stories: [],
    contract: [],
    githubUsername: null,
    repoUrl: null,
    startedAt: null,
    deadlineAt: null,
    submittedAt: null,
    submittedSha: null,
    pushes: [],
    ...overrides,
  };
}

export const SHA_A = 'a'.repeat(40);
export const SHA_B = 'b1c2d3e'.padEnd(40, '0');
