import { describe, expect, it } from 'vitest';
import {
  accountingFromDraft,
  checkEvidence,
  groupEntries,
  normalizeRef,
  parseAmount,
  validateAccounting,
  type EntryRow,
} from './case';

const entry = (debit: string, credit: string, account = '1105'): EntryRow => ({
  id: `je-${account}-${debit}-${credit}`,
  account,
  debit,
  credit,
  memo: '',
});

describe('parseAmount', () => {
  it('reads Excel-style amounts in both locales and with currency symbols', () => {
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount('1.234,56')).toBe(1234.56);
    expect(parseAmount('$ 45')).toBe(45);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
});

describe('normalizeRef', () => {
  it('pads and uppercases workbook references and rejects unknown prefixes', () => {
    expect(normalizeRef('bk-31', ['BK', 'LB'])).toBe('BK-0031');
    expect(normalizeRef('LB 19', ['BK', 'LB'])).toBe('LB-0019');
    expect(normalizeRef('XX-1', ['BK', 'LB'])).toBeNull();
  });
});

describe('groupEntries', () => {
  it('closes an entry when its debits equal its credits', () => {
    const groups = groupEntries([
      entry('45', '', '5305'),
      entry('', '45'),
      entry('100', ''),
      entry('', '60'),
      entry('', '40'),
      entry('10', ''),
    ]);
    expect(groups.map((g) => g.rows)).toEqual([[0, 1], [2, 3, 4], [5]]);
  });
});

describe('validateAccounting', () => {
  const note =
    'The bank charged a maintenance fee that was not recorded in the books; we record it now.';

  it('sends 0 on the empty side of each line, as the strict contract requires', () => {
    const result = validateAccounting(
      accountingFromDraft({
        reconciliationItems: [{ transactionRef: 'BK-0031', kind: 'BANK_FEE', amount: 45 }],
        adjustingEntries: [
          { account: '5305', debit: 45, memo: 'Bank fee' },
          { account: '1105', credit: 45, memo: '' },
        ],
        note,
      }),
    );
    expect(result.ok && result.data.adjustingEntries).toEqual([
      { account: '5305', debit: 45, credit: 0, memo: 'Bank fee' },
      { account: '1105', debit: 0, credit: 45, memo: '' },
    ]);
  });

  it('flags lines with both sides, unreadable amounts and unbalanced totals', () => {
    const state = accountingFromDraft({
      reconciliationItems: [{ transactionRef: 'BK-0031', kind: 'BANK_FEE', amount: 45 }],
      note,
    });
    const result = validateAccounting({
      ...state,
      adjustingEntries: [entry('45', '45', '5305'), entry('', 'x'), entry('', '10')],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors['adjustingEntries.0']).toEqual({ kind: 'oneSide' });
    expect(result.errors['adjustingEntries.1.credit']).toEqual({ kind: 'number' });
    expect(result.errors.adjustingEntries).toEqual({ kind: 'unbalanced' });
  });
});

describe('checkEvidence', () => {
  it('accepts only non-empty .xlsx files up to 5 MB', () => {
    expect(checkEvidence({ name: 'work.XLSX', size: 10, type: '' })).toEqual({ ok: true });
    expect(checkEvidence({ name: 'work.xlsm', size: 10, type: '' })).toEqual({
      ok: false,
      reason: 'type',
    });
    expect(checkEvidence({ name: 'work.xlsx', size: 0, type: '' })).toEqual({
      ok: false,
      reason: 'empty',
    });
    expect(checkEvidence({ name: 'work.xlsx', size: 6 * 1024 * 1024, type: '' })).toEqual({
      ok: false,
      reason: 'size',
    });
  });
});
