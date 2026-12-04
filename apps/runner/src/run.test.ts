import type { RunnerRequest } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { checkPlan } from './run.js';
import { API_STRATEGY, QA_STRATEGY, strategyFor } from './strategy.js';

const base: RunnerRequest = {
  runId: '0b9f0a52-3a0e-4d8e-9a43-6a2b1f3c9d10',
  challengeId: '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f',
  purpose: 'VALIDATE_QA',
  template: 'QA',
  workspace: { kind: 'bundle', url: 'https://r2.example.com/b.gz?sig=1' },
  hiddenTestsUrl: 'https://r2.example.com/t.bin?sig=2',
  callbackUrl: 'https://api.example.com/internal/v1/runner/runs/x/result',
  variants: [
    { key: 'BUG-1', replacements: [{ path: 'src/a.ts', find: 'a', replace: 'b' }] },
    { key: 'ALL_BUGS', replacements: [{ path: 'src/a.ts', find: 'a', replace: 'b' }] },
  ],
};

const plan = (req: Partial<RunnerRequest>) => {
  const full = { ...base, ...req };
  return () => checkPlan(full, strategyFor(full.template));
};

describe('checkPlan', () => {
  it('accepts VALIDATE_QA on the QA template with a bundle and unique variant keys', () => {
    expect(plan({})()).toBe(QA_STRATEGY);
    expect(plan({ variants: undefined })()).toBe(QA_STRATEGY);
  });

  it('keeps the F4 purposes on API and FULLSTACK', () => {
    const noVariants = { ...base, variants: undefined };
    for (const purpose of ['VALIDATE_REFERENCE', 'VALIDATE_TEMPLATE', 'GRADE'] as const) {
      expect(checkPlan({ ...noVariants, template: 'API', purpose }, API_STRATEGY)).toBe(
        API_STRATEGY,
      );
    }
  });

  it('rejects VALIDATE_QA outside the QA template and unknown templates', () => {
    expect(plan({ template: 'API' })).toThrow(/purpose_not_supported: VALIDATE_QA for API/);
    expect(plan({ template: 'PRODUCT' })).toThrow(/template_not_supported: PRODUCT/);
  });

  it('GRADE of QA needs the candidate repo and the reference app; variants are allowed', () => {
    const repo = { kind: 'repo' as const, fullName: 'org/repo', sha: 'a'.repeat(40) };
    const grade = { purpose: 'GRADE' as const, workspace: repo, baseSha: 'b'.repeat(40) };
    expect(plan({ ...grade, referenceAppUrl: 'https://r2.example.com/ref.gz?sig=3' })()).toBe(
      QA_STRATEGY,
    );
    expect(plan({ ...grade })).toThrow(/qa_grade_needs_reference_app/);
    expect(
      plan({ ...grade, workspace: base.workspace, referenceAppUrl: 'https://r2.example.com/r' }),
    ).toThrow(/qa_grade_needs_repo/);
  });

  it('keeps baseSha for GRADE and referenceAppUrl for GRADE of QA only', () => {
    const noVariants = { ...base, variants: undefined };
    expect(() =>
      checkPlan(
        { ...noVariants, template: 'API', purpose: 'VALIDATE_REFERENCE', baseSha: 'b'.repeat(40) },
        API_STRATEGY,
      ),
    ).toThrow(/base_sha_only_for_grade/);
    expect(() =>
      checkPlan(
        {
          ...noVariants,
          template: 'API',
          purpose: 'GRADE',
          referenceAppUrl: 'https://r2.example.com/r',
        },
        API_STRATEGY,
      ),
    ).toThrow(/reference_app_only_for_qa_grade/);
  });

  it('rejects variants on other purposes, repo workspaces and duplicate keys', () => {
    expect(() =>
      checkPlan({ ...base, template: 'API', purpose: 'VALIDATE_REFERENCE' }, API_STRATEGY),
    ).toThrow(/variants_only_for_qa/);
    expect(
      plan({ workspace: { kind: 'repo', fullName: 'org/repo', sha: 'a'.repeat(40) } }),
    ).toThrow(/validate_qa_needs_bundle/);
    const dup = base.variants?.[0];
    expect(plan({ variants: dup ? [dup, dup] : [] })).toThrow(/duplicate_variant_key/);
  });
});
