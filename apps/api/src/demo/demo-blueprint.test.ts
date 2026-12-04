import {
  behavioralEvaluationSchema,
  behavioralScore,
  candidateProfileSchema,
  contractEndpointSchema,
  defenseEvaluationResultSchema,
  defenseQuestionSchema,
  defenseScore,
  gradeDiffSchema,
  gradePartSummarySchema,
  overallGradeScore,
  reviewPartSchema,
  staticPartSchema,
  testsPartSchema,
  userStorySchema,
} from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import {
  buildDemoBlueprint,
  DEMO_ORG_NAME,
  DEMO_SERVICE_LINES,
  DEMO_SERVICE_PATH,
} from './demo-blueprint.data.js';
import {
  demoBankQuestions,
  demoMetaSchema,
  newDemoMeta,
  verifiedBehavioral,
  verifiedDefense,
} from './demo-blueprint.js';

describe.each(['es', 'en'] as const)('demo blueprint (%s)', (language) => {
  const bp = buildDemoBlueprint(language);

  it('is deterministic', () => {
    expect(buildDemoBlueprint(language)).toEqual(bp);
  });

  it('uses the fictional TechTeam Solutions company and synthetic people only', () => {
    expect(bp.organizationName).toBe('TechTeam Solutions');
    expect(DEMO_ORG_NAME).toBe('TechTeam Solutions');
    for (const candidate of Object.values(bp.candidates)) {
      expect(candidate.email).toMatch(/@example\.com$/);
      expect(candidateProfileSchema.safeParse(candidate.profile).success).toBe(true);
    }
    const emails = Object.values(bp.candidates).map((c) => c.email);
    expect(new Set(emails).size).toBe(emails.length);
  });

  it('has a valid challenge (3 stories, contract and hidden test names)', () => {
    expect(bp.challenge.stories.map((s) => userStorySchema.parse(s).key)).toEqual([
      'HU-1',
      'HU-2',
      'HU-3',
    ]);
    for (const endpoint of bp.challenge.contract) contractEndpointSchema.parse(endpoint);
    for (const t of bp.challenge.hiddenTestNames) {
      expect(t.name.startsWith(`[${t.storyKey}][${t.criterionKey}]`)).toBe(true);
    }
  });

  it('behavioral evaluation validates and keeps every quote (0 discarded)', () => {
    behavioralEvaluationSchema.parse(bp.behavioral.evaluation);
    const { evaluation, discarded } = verifiedBehavioral(bp);
    expect(discarded).toBe(0);
    expect(evaluation.competencies.every((c) => c.score !== null)).toBe(true);
    expect(behavioralScore(evaluation)).toBe(80);
  });

  it('grade parts validate against the shared grading schemas', () => {
    testsPartSchema.parse(bp.grade.tests);
    staticPartSchema.parse(bp.grade.staticPart);
    gradeDiffSchema.parse(bp.grade.diff);
    for (const part of bp.grade.parts) gradePartSummarySchema.parse(part);
    expect(bp.grade.parts.reduce((sum, p) => sum + p.weight, 0)).toBe(100);
    expect(bp.grade.score).toBe(overallGradeScore(bp.grade.parts));
    reviewPartSchema.parse({
      status: 'ok',
      errorCode: null,
      promptRef: 'fixture:demo-blueprint',
      provider: 'fake',
      model: 'demo-fixture',
      discarded: 0,
      summary: bp.grade.review.summary,
      dimensions: bp.grade.review.dimensions,
      comments: bp.grade.comments.map((c) => ({
        ...c,
        id: '00000000-0000-7000-8000-000000000001',
        postedToPr: false,
      })),
      inputTruncated: false,
      pullRequest: null,
    });
    expect(bp.grade.review.dimensions).toHaveLength(7);
  });

  it('every review comment and code evidence points at a real line of the diff', () => {
    const lineText = (line: number) => DEMO_SERVICE_LINES[line - 1] ?? '';
    for (const c of bp.grade.comments) {
      expect(c.path).toBe(DEMO_SERVICE_PATH);
      expect(lineText(c.line)).toContain(c.quote);
    }
    for (const d of bp.grade.review.dimensions) {
      for (const e of d.evidence) {
        if (e.kind === 'code') expect(lineText(e.line)).toContain(e.quote);
      }
    }
  });

  it('defense bank anchors exist in the snapshot and the evaluation keeps every quote', () => {
    for (const q of demoBankQuestions(bp)) {
      defenseQuestionSchema.parse(q);
      if (q.anchor.kind !== 'code') throw new Error('expected a code anchor');
      expect(q.anchor.excerpt).toContain(q.anchor.quote);
    }
    const { evaluation, discarded } = verifiedDefense(bp);
    expect(discarded).toBe(0);
    defenseEvaluationResultSchema.parse(evaluation);
    expect(defenseScore(evaluation)).not.toBeNull();
  });
});

describe('demo meta', () => {
  it('generates fresh, valid ids per demo', () => {
    const a = demoMetaSchema.parse(newDemoMeta('es'));
    const b = newDemoMeta('es');
    expect(a.sampleInterviewId).not.toBe(b.sampleInterviewId);
  });
});
