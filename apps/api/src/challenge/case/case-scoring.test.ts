import {
  accountingCaseAnswersSchema,
  auditCaseAnswersSchema,
  type AccountingCaseAnswers,
  type AuditCaseAnswers,
} from '@hiremind/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSampleAccountingCase, loadSampleAuditCase } from '../challenge-samples.js';
import { generateAccountingDataset, type AccountingDataset } from './accounting-dataset.js';
import { generateAuditDataset, type AuditDataset } from './audit-dataset.js';
import { FIXTURE_CASE_SEED } from './case-key.js';
import { accountCode, scoreCaseAnswers } from './case-scoring.js';
import { accountingDemoAnswers, auditDemoAnswers } from './demo-solutions.js';

let accounting: AccountingDataset;
let audit: AuditDataset;
let accountingAnswers: AccountingCaseAnswers;
let auditAnswers: AuditCaseAnswers;

beforeAll(async () => {
  const accountingCase = await loadSampleAccountingCase();
  accounting = generateAccountingDataset(accountingCase, FIXTURE_CASE_SEED, 'es');
  accountingAnswers = accountingDemoAnswers(
    accounting,
    new Map(accountingCase.chartOfAccounts.map((a) => [a.code, a.name])),
  );
  audit = generateAuditDataset(await loadSampleAuditCase(), FIXTURE_CASE_SEED);
  auditAnswers = auditDemoAnswers(audit);
});

describe('accountCode', () => {
  it('reads the leading account code', () => {
    expect(accountCode('6105 Comisiones bancarias')).toBe('6105');
    expect(accountCode('  1101')).toBe('1101');
    expect(accountCode('Comisiones 6105')).toBeNull();
    expect(accountCode('12')).toBeNull();
    expect(accountCode(undefined)).toBeNull();
  });
});

describe('scoreCaseAnswers: accounting', () => {
  it('the demo answers score 100 with every item detected', () => {
    const score = scoreCaseAnswers(accounting.key, accountingAnswers);
    expect(score.kind).toBe('ACCOUNTING');
    expect(score.score).toBe(100);
    expect(score.detected).toBe(score.expected);
    expect(score.falsePositives).toEqual([]);
    expect(score.items.every((i) => i.found && i.kindCorrect && i.amountCorrect)).toBe(true);
  });

  it('accepts amounts within the tolerance and penalizes wrong kinds and amounts', () => {
    const items = accountingAnswers.reconciliationItems;
    const [first, second, ...rest] = items;
    if (first === undefined || second === undefined) throw new Error('missing items');
    const nudged = scoreCaseAnswers(accounting.key, {
      ...accountingAnswers,
      reconciliationItems: [{ ...first, amount: first.amount + 0.5 }, second, ...rest],
    });
    expect(nudged.score).toBe(100);
    const wrongKind = first.kind === 'BANK_FEE' ? 'INTEREST_INCOME' : 'BANK_FEE';
    const wrong = scoreCaseAnswers(accounting.key, {
      ...accountingAnswers,
      reconciliationItems: [
        { ...first, kind: wrongKind, amount: first.amount + 50 },
        second,
        ...rest,
      ],
    });
    const part = wrong.parts.find((p) => p.key === 'reconciliation');
    expect(part?.score).toBeCloseTo(1 - 0.5 / items.length, 5);
    expect(wrong.items.find((i) => i.found && !i.kindCorrect && !i.amountCorrect)).toBeDefined();
  });

  it('missing items and false positives lower the score', () => {
    const half = accountingAnswers.reconciliationItems.slice(0, 2);
    const partial = scoreCaseAnswers(accounting.key, {
      ...accountingAnswers,
      reconciliationItems: half,
    });
    expect(partial.detected).toBe(2);
    expect(partial.score).toBeLessThan(100);

    const noisy = scoreCaseAnswers(accounting.key, {
      ...accountingAnswers,
      reconciliationItems: [
        ...accountingAnswers.reconciliationItems,
        { transactionRef: 'BK-9998', kind: 'BANK_FEE', amount: 1 },
      ],
    });
    expect(noisy.falsePositives).toEqual(['BK-9998']);
    expect(noisy.score).toBeLessThan(100);
  });

  it('adjusting entries must match account, side and amount; extra lines cost points', () => {
    const flipped = accountingAnswers.adjustingEntries.map((l) => ({
      ...l,
      debit: l.credit,
      credit: l.debit,
    }));
    const wrongSide = scoreCaseAnswers(accounting.key, {
      ...accountingAnswers,
      adjustingEntries: flipped,
    });
    expect(wrongSide.parts.find((p) => p.key === 'adjustingEntries')?.score).toBe(0);
    const extra = scoreCaseAnswers(accounting.key, {
      ...accountingAnswers,
      adjustingEntries: [
        ...accountingAnswers.adjustingEntries,
        { account: '1101 Caja', debit: 10, credit: 0, memo: 'extra' },
      ],
    });
    expect(extra.parts.find((p) => p.key === 'adjustingEntries')?.score).toBeLessThan(1);
  });

  it('scores an empty draft as 0 without throwing', () => {
    const score = scoreCaseAnswers(accounting.key, {});
    expect(score.score).toBe(0);
    expect(score.detected).toBe(0);
  });
});

describe('scoreCaseAnswers: audit', () => {
  it('the demo answers score 100', () => {
    const score = scoreCaseAnswers(audit.key, auditAnswers);
    expect(score.kind).toBe('AUDIT');
    expect(score.score).toBe(100);
    expect(score.falsePositives).toEqual([]);
  });

  it('a wrong deviation type keeps the reference credit only', () => {
    const [first, ...rest] = auditAnswers.exceptions;
    if (first === undefined) throw new Error('no exceptions');
    const wrongType =
      first.deviationType === 'DUPLICATE_PAYMENT' ? 'INVOICE_WITHOUT_PO' : 'DUPLICATE_PAYMENT';
    const score = scoreCaseAnswers(audit.key, {
      ...auditAnswers,
      exceptions: [{ ...first, deviationType: wrongType }, ...rest],
    });
    expect(score.score).toBeLessThan(100);
    expect(score.detected).toBe(score.expected);
  });

  it('an incoherent sample loses the sample part', () => {
    const outside = scoreCaseAnswers(audit.key, {
      ...auditAnswers,
      sample: { ...auditAnswers.sample, transactionRefs: ['FAC-9999'], size: 1 },
    });
    expect(outside.parts.find((p) => p.key === 'sample')?.score).toBe(0);
    expect(outside.score).toBe(85);
    const sizeMismatch = scoreCaseAnswers(audit.key, {
      ...auditAnswers,
      sample: { ...auditAnswers.sample, size: auditAnswers.sample.size + 1 },
    });
    expect(sizeMismatch.parts.find((p) => p.key === 'sample')?.score).toBe(0);
  });

  it('false positives are counted once per reference', () => {
    const fp = { transactionRef: 'FAC-0001', deviationType: 'DUPLICATE_PAYMENT' as const };
    const flagged = new Set(audit.key.deviations.flatMap((d) => d.acceptedRefs));
    const ref = audit.transactions.map((t) => t.ref).find((r) => !flagged.has(r));
    if (ref === undefined) throw new Error('no clean transaction');
    const score = scoreCaseAnswers(audit.key, {
      ...auditAnswers,
      exceptions: [
        ...auditAnswers.exceptions,
        { ...fp, transactionRef: ref },
        { ...fp, transactionRef: ref },
      ],
    });
    expect(score.falsePositives).toEqual([ref]);
  });
});

describe('answer schemas', () => {
  it('reject unknown fields and invalid entries', () => {
    expect(
      accountingCaseAnswersSchema.safeParse({ ...accountingAnswers, extra: true }).success,
    ).toBe(false);
    expect(
      auditCaseAnswersSchema.safeParse({
        ...auditAnswers,
        sample: { ...auditAnswers.sample, transactionRefs: ['FAC-1', 'FAC-1'] },
      }).success,
    ).toBe(false);
  });
});
