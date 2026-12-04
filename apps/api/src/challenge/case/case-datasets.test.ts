import {
  accountingAnswerKeySchema,
  accountingErrorTypeSchema,
  auditAnswerKeySchema,
  auditDeviationTypeSchema,
  type GeneratedAccountingCase,
  type GeneratedAuditCase,
} from '@hiremind/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSampleAccountingCase, loadSampleAuditCase } from '../challenge-samples.js';
import {
  checkAccountingDataset,
  generateAccountingDataset,
  reconcileAccounting,
  validateAccountingScenario,
} from './accounting-dataset.js';
import {
  auditTransactions,
  checkAuditDataset,
  generateAuditDataset,
  validateAuditScenario,
} from './audit-dataset.js';

let accounting: GeneratedAccountingCase;
let audit: GeneratedAuditCase;

beforeAll(async () => {
  accounting = await loadSampleAccountingCase();
  audit = await loadSampleAuditCase();
});

describe('accounting dataset (bank reconciliation)', () => {
  it('the fixture scenario passes the semantic checks', () => {
    expect(validateAccountingScenario(accounting, 'es')).toEqual([]);
  });

  it('is deterministic: same seed and scenario give the same rows and key', () => {
    const a = generateAccountingDataset(accounting, 4242, 'es');
    const b = generateAccountingDataset(accounting, 4242, 'es');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = generateAccountingDataset(accounting, 4243, 'es');
    expect(JSON.stringify(c.bank)).not.toBe(JSON.stringify(a.bank));
  });

  it.each([1, 7, 99, 2026, 123456, 987654321])(
    'seed %i: ~250 lines, coherent key, every seeded error detectable once',
    (seed) => {
      const dataset = generateAccountingDataset(accounting, seed, 'es');
      expect(checkAccountingDataset(accounting, dataset)).toEqual([]);
      expect(accountingAnswerKeySchema.safeParse(dataset.key).success).toBe(true);
      const total = dataset.bank.length + dataset.book.length;
      expect(total).toBeGreaterThanOrEqual(200);
      expect(total).toBeLessThanOrEqual(320);
      expect(dataset.key.reconciliationItems).toHaveLength(accounting.seededErrors.length);
    },
  );

  it('covers every error type and each one is found by the reference reconciler', () => {
    const scenario = structuredClone(accounting);
    // Una de cada tipo más una repetida: todas detectables.
    const types = accountingErrorTypeSchema.options;
    scenario.seededErrors = [...types, 'BANK_FEE' as const].map((type, i) => ({
      key: `E-${String(i + 1)}`,
      type,
      amount: type === 'BANK_FEE' || type === 'INTEREST_INCOME' ? 12.5 + i : 1834.25 + i * 100,
      date: type === 'DEPOSIT_IN_TRANSIT' ? '2026-10-30' : '2026-10-1' + String(i),
      description: 'Diferencia sembrada para la prueba.',
    }));
    expect(validateAccountingScenario(scenario, null)).toEqual([]);
    const dataset = generateAccountingDataset(scenario, 31, 'es');
    expect(checkAccountingDataset(scenario, dataset)).toEqual([]);
    const found = reconcileAccounting(dataset)
      .map((d) => d.kind)
      .sort();
    expect(found).toEqual([...types, 'BANK_FEE'].sort());
  });

  it('the coherence check catches a tampered dataset', () => {
    const dataset = generateAccountingDataset(accounting, 5, 'es');
    const tampered = structuredClone(dataset);
    // Una línea del banco sin contrapartida: diferencia no sembrada.
    const [first] = tampered.bank;
    if (first === undefined) throw new Error('empty bank statement');
    tampered.bank.push({ ...first, ref: 'BK-9999', document: 'ND-0000' });
    expect(checkAccountingDataset(accounting, tampered).join('\n')).toMatch(/unexpected/);
    const wrongKey = structuredClone(dataset);
    wrongKey.key.adjustedBalance += 10;
    expect(checkAccountingDataset(accounting, wrongKey).join('\n')).toMatch(/adjusted balance/);
  });

  it('rejects scenarios the generator cannot honor', () => {
    const scenario = structuredClone(accounting);
    scenario.chartOfAccounts = scenario.chartOfAccounts.map((a) =>
      a.role === 'BANK_FEES' ? { ...a, role: 'OTHER' as const } : a,
    );
    scenario.seededErrors = scenario.seededErrors.map((e) =>
      e.type === 'DEPOSIT_IN_TRANSIT' ? { ...e, date: '2026-10-10' } : e,
    );
    const errors = validateAccountingScenario(scenario, null).join('\n');
    expect(errors).toMatch(/role BANK_FEES/);
    expect(errors).toMatch(/last 3 days/);
    const transposition = structuredClone(accounting);
    transposition.seededErrors = transposition.seededErrors.map((e) =>
      e.type === 'TRANSPOSITION' ? { ...e, amount: 1111.11 } : e,
    );
    expect(validateAccountingScenario(transposition, null).join('\n')).toMatch(/transpose/);
    expect(validateAccountingScenario(accounting, 'en').join('\n')).toMatch(/English/);
  });
});

describe('audit dataset (P2P test of controls)', () => {
  it('the fixture scenario passes the semantic checks', () => {
    expect(validateAuditScenario(audit, 'es')).toEqual([]);
  });

  it('is deterministic: same seed and scenario give the same rows and key', () => {
    const a = generateAuditDataset(audit, 77);
    const b = generateAuditDataset(audit, 77);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(generateAuditDataset(audit, 78).transactions)).not.toBe(
      JSON.stringify(a.transactions),
    );
  });

  it.each([1, 7, 99, 2026, 123456, 987654321])(
    'seed %i: 300-500 transactions, coherent key, every deviation detectable once',
    (seed) => {
      const dataset = generateAuditDataset(audit, seed);
      expect(checkAuditDataset(audit, dataset)).toEqual([]);
      expect(auditAnswerKeySchema.safeParse(dataset.key).success).toBe(true);
      expect(dataset.key.deviations).toHaveLength(audit.seededDeviations.length);
    },
  );

  it('covers every deviation type and each one is found by the reference auditor', () => {
    const scenario = structuredClone(audit);
    const types = auditDeviationTypeSchema.options;
    scenario.seededDeviations = [...types, 'SOD_VENDOR_APPROVAL' as const].map((type, i) => ({
      key: `D-${String(i + 1)}`,
      type,
      controlId: 'C-1',
      description: 'Desviación sembrada para la prueba.',
    }));
    expect(validateAuditScenario(scenario, null)).toEqual([]);
    const dataset = generateAuditDataset(scenario, 11);
    expect(checkAuditDataset(scenario, dataset)).toEqual([]);
    const found = auditTransactions(scenario, dataset)
      .map((d) => d.type)
      .sort();
    expect(found).toEqual([...types, 'SOD_VENDOR_APPROVAL'].sort());
  });

  it('the coherence check catches a normal row that breaks a control', () => {
    const dataset = generateAuditDataset(audit, 3);
    const flagged = new Set(dataset.key.deviations.flatMap((d) => d.acceptedRefs));
    const tampered = structuredClone(dataset);
    const row = tampered.transactions.find((t) => !flagged.has(t.ref) && t.amount > 200_000);
    if (row === undefined) throw new Error('no clean row above the PO threshold');
    row.poNumber = null;
    expect(checkAuditDataset(audit, tampered).join('\n')).toMatch(/unexpected/);
  });

  it('rejects scenarios the generator cannot honor', () => {
    const scenario = structuredClone(audit);
    scenario.users = scenario.users.map((u) =>
      u.role === 'APPROVER' ? { ...u, approvalLimit: 100000 } : u,
    );
    scenario.seededDeviations = scenario.seededDeviations.map((d) =>
      d.key === 'D-1' ? { ...d, controlId: 'C-9' } : d,
    );
    const errors = validateAuditScenario(scenario, null).join('\n');
    expect(errors).toMatch(/different approval limits/);
    expect(errors).toMatch(/C-9 is not in the RCM/);
  });
});
