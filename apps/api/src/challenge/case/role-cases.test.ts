import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  accountingCaseAnswersSchema,
  auditCaseAnswersSchema,
  hrDeliverableSchema,
  type GeneratedHrCase,
} from '@hiremind/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  loadSampleAccountingCase,
  loadSampleAuditCase,
  loadSampleHrCase,
} from '../challenge-samples.js';
import { generateAccountingDataset } from './accounting-dataset.js';
import { generateAuditDataset } from './audit-dataset.js';
import { decryptCaseKey, encryptCaseKey, FIXTURE_CASE_SEED } from './case-key.js';
import { scoreCaseAnswers } from './case-scoring.js';
import { buildDemoSolutions } from './demo-solutions.js';
import {
  candidateAccountingCase,
  candidateAuditCase,
  candidateHrCase,
  validateGeneratedHrCase,
} from './role-cases.js';
import { inspectEvidence } from './xlsx-evidence.js';

const DEMO_DIR = resolve(import.meta.dirname, '../../../../../demo-solutions');
const readJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(resolve(DEMO_DIR, path), 'utf8')) as unknown;

let hr: GeneratedHrCase;
beforeAll(async () => {
  hr = await loadSampleHrCase();
});

describe('HR case validation', () => {
  it('the fixture passes', () => {
    expect(validateGeneratedHrCase(hr, 'es')).toEqual([]);
  });

  it('requires bias and labor-compliance traps, ordered profiles and a 100-point rubric', () => {
    const broken = structuredClone(hr);
    broken.traps = broken.traps.map((t) => ({ ...t, kind: 'BIAS' as const }));
    broken.candidateProfiles = broken.candidateProfiles.map((p, i) =>
      i === 0 ? { ...p, ref: 'P-9' } : p,
    );
    broken.rubric = broken.rubric.map((r, i) => (i === 0 ? { ...r, weight: r.weight + 5 } : r));
    const errors = validateGeneratedHrCase(broken, 'es').join('\n');

    expect(errors).toMatch(/LABOR_COMPLIANCE trap/);
    expect(errors).toMatch(/P-1/);
    expect(errors).toMatch(/add up to 100/);
  });

  it('flags a case written in the wrong language', () => {
    expect(validateGeneratedHrCase(hr, 'en').length).toBeGreaterThan(0);
  });
});

describe('candidate views never leak hidden fields', () => {
  it('accounting, audit and HR', async () => {
    const accounting = candidateAccountingCase(await loadSampleAccountingCase());
    const audit = candidateAuditCase(await loadSampleAuditCase());
    const hrView = candidateHrCase(hr);
    for (const view of [accounting, audit, hrView]) {
      const text = JSON.stringify(view);
      for (const hidden of [
        'seededErrors',
        'seededDeviations',
        'expectedInsights',
        'traps',
        'descriptors',
      ]) {
        expect(text).not.toContain(hidden);
      }
    }
    expect(hrView.rubric.every((r) => Object.keys(r).sort().join() === 'key,title,weight')).toBe(
      true,
    );
  });
});

describe('case key encryption', () => {
  it('round-trips with the challenge id as AAD and fails with another id', async () => {
    const key = generateAuditDataset(await loadSampleAuditCase(), 7).key;
    const secret = Buffer.alloc(32, 7).toString('base64');
    const cipher = encryptCaseKey(key, secret, 'challenge-a');
    expect(cipher).not.toContain('FAC-');
    expect(decryptCaseKey(cipher, secret, 'challenge-a')).toEqual(key);
    expect(decryptCaseKey(cipher, secret, 'challenge-b')).toBeNull();
    expect(decryptCaseKey(cipher, undefined, 'challenge-a')).toBeNull();
  });
});

describe('demo-solutions', () => {
  it('committed answers match the generator and score 100', async () => {
    const solutions = await buildDemoSolutions();
    const accountingAnswers = accountingCaseAnswersSchema.parse(
      await readJson('accounting-la-ceiba/answers.json'),
    );
    const auditAnswers = auditCaseAnswersSchema.parse(
      await readJson('audit-el-roble/answers.json'),
    );
    expect(accountingAnswers).toEqual(solutions.accounting.answers);
    expect(auditAnswers).toEqual(solutions.audit.answers);

    const accountingKey = generateAccountingDataset(
      await loadSampleAccountingCase(),
      FIXTURE_CASE_SEED,
      'es',
    ).key;
    const auditKey = generateAuditDataset(await loadSampleAuditCase(), FIXTURE_CASE_SEED).key;
    expect(scoreCaseAnswers(accountingKey, accountingAnswers).score).toBe(100);
    expect(scoreCaseAnswers(auditKey, auditAnswers).score).toBe(100);
  });

  it('the working workbooks pass the evidence reader with formulas', async () => {
    for (const dir of ['accounting-la-ceiba', 'audit-el-roble']) {
      const bytes = await readFile(resolve(DEMO_DIR, dir, 'working.xlsx'));
      const signals = inspectEvidence(bytes, 'working.xlsx');
      expect(signals.formulaCells).toBeGreaterThan(0);
      expect(signals.sheetCount).toBeGreaterThan(1);
    }
  });

  it('the HR deliverable validates against the contract', async () => {
    const deliverable = hrDeliverableSchema.parse(await readJson('hr-telecable/deliverable.json'));
    expect(deliverable.candidateAssessment.map((a) => a.profileRef).sort()).toEqual(
      hr.candidateProfiles.map((p) => p.ref),
    );
  });
});
