import type { CandidateDeliverable } from '@hiremind/shared';
import type { ChallengeDetail } from '@/lib/api/challenge';

/** Fixtures de F4.5 (QA y PRODUCT). */
export const productCase: NonNullable<ChallengeDetail['product']> = {
  title: 'Clinic booking revamp',
  businessContext:
    'A chain of 12 dental clinics loses patients because booking by phone is slow and no-shows are high. The board wants a plan for the next quarter.',
  stakeholder: {
    name: 'Marta Ruiz',
    role: 'Operations director',
    goals: ['Cut no-shows by 30%', 'Free reception staff from phone calls'],
    personality: 'Direct and impatient; pushes back on anything without data.',
  },
  customerNotes: [
    { who: 'Patient, 34', quote: 'I gave up after waiting 12 minutes on the phone.' },
    { who: 'Receptionist', quote: 'Half my morning is rescheduling appointments.' },
    { who: 'Dentist', quote: 'Empty slots at 9am kill the whole day plan.' },
  ],
  metrics: [
    { name: 'No-show rate', value: '18%', note: 'Industry average 10%' },
    { name: 'Avg. call wait', value: '7m 40s' },
  ],
  messyBacklog: Array.from({ length: 8 }, (_, i) => ({
    id: `B-${i + 1}`,
    text: `Backlog item number ${i + 1}`,
    source: i % 2 ? 'Sales' : 'Support',
  })),
  constraints: ['Two developers for one quarter', 'Must work with the current PMS'],
  task: 'Write the prioritized user stories for the first release, the MVP and why you chose that order.',
  rubric: [
    {
      key: 'R-1',
      title: 'Prioritization',
      description: 'Order follows impact and data from the case.',
      weight: 40,
      levels: ['No order logic', 'Some logic', 'Clear logic', 'Data-driven and explicit'],
    },
    {
      key: 'R-2',
      title: 'Story quality',
      description: 'Stories are small, testable and have Gherkin criteria.',
      weight: 35,
      levels: ['Vague stories', 'Partly testable', 'Testable', 'Crisp and complete'],
    },
    {
      key: 'R-3',
      title: 'Scope',
      description: 'MVP is minimal and out-of-scope is explicit.',
      weight: 25,
      levels: ['Everything in', 'Too big', 'Reasonable', 'Sharp MVP'],
    },
  ],
  expectedInsights: [
    'Reminders attack no-shows faster than online booking.',
    'Phone wait is a symptom of rescheduling load.',
    'The PMS constraint rules out a full rebuild.',
  ],
};

export const qaBugs: NonNullable<ChallengeDetail['qa']>['bugs'] = [
  {
    key: 'BUG-2',
    title: 'Negative stock accepted',
    description: 'POST /products accepts a negative stock and answers 201.',
    storyKey: 'HU-1',
    criterionKey: 'AC-1',
    severity: 'HIGH',
    detectedByReference: true,
  },
  {
    key: 'BUG-1',
    title: 'Wrong status on missing product',
    description: 'GET /products/{id} answers 500 instead of 404 for an unknown id.',
    storyKey: 'HU-2',
    criterionKey: 'AC-1',
    severity: 'MEDIUM',
    detectedByReference: false,
  },
  {
    key: 'BUG-10',
    title: 'Name not trimmed',
    description: 'Product names keep leading spaces, so duplicates slip through.',
    storyKey: 'HU-3',
    criterionKey: 'AC-1',
    severity: 'LOW',
    detectedByReference: null,
  },
];

const { expectedInsights: _insights, rubric, ...candidateCase } = productCase;
void _insights;

export function candidateDeliverable(
  overrides: Partial<CandidateDeliverable> = {},
): CandidateDeliverable {
  return {
    status: 'READY',
    language: 'en',
    durationMinutes: 60,
    template: 'PRODUCT',
    case: null,
    draft: null,
    hrCase: null,
    hrDraft: null,
    savedAt: null,
    startedAt: null,
    deadlineAt: null,
    submittedAt: null,
    ...overrides,
  };
}

export function inProgressDeliverable(
  overrides: Partial<CandidateDeliverable> = {},
): CandidateDeliverable {
  return candidateDeliverable({
    status: 'IN_PROGRESS',
    case: {
      ...candidateCase,
      rubric: rubric.map(({ key, title, weight }) => ({ key, title, weight })),
    },
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    deadlineAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  });
}
