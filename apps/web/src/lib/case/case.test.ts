import { describe, expect, it } from 'vitest';
import {
  accountingFromDraft,
  accountingWithPrefill,
  auditFromDraft,
  auditWithPrefill,
  checkEvidence,
  groupEntries,
  normalizeRef,
  parseAmount,
  prefillCounts,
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

describe('prefill from the workbook', () => {
  it('replaces the accounting tables and keeps the written note', () => {
    const state = accountingFromDraft({
      reconciliationItems: [{ transactionRef: 'BK-0001', kind: 'BANK_FEE', amount: 1 }],
      note: 'Mi nota redactada',
    });
    const prefill = {
      accounting: {
        reconciliationItems: [{ transactionRef: 'LB-0040', amount: 1250 }],
        adjustingEntries: [{ account: '1105', credit: 35.5 }],
      },
    };
    const next = accountingWithPrefill(state, prefill);
    expect(next?.reconciliationItems.map((row) => row.transactionRef)).toEqual(['LB-0040']);
    // Tipo sin reconocer en el Excel: queda vacío para que lo elija en la página.
    expect(next?.reconciliationItems[0]?.kind).toBe('');
    expect(next?.adjustingEntries.map((row) => [row.account, row.credit])).toEqual([
      ['1105', '35.5'],
    ]);
    expect(next?.note).toBe('Mi nota redactada');
    expect(prefillCounts(prefill)).toEqual({ first: 1, second: 1 });
    // Un libro de auditoría no toca un caso de contabilidad.
    expect(accountingWithPrefill(state, { audit: { exceptions: [] } })).toBeNull();
  });

  it('replaces the audit sample refs and exceptions and keeps method, size and findings', () => {
    const state = auditFromDraft({
      sample: { method: 'RANDOM', size: 25, justification: 'Porque sí', transactionRefs: [] },
      findings: [{ condition: 'Hallazgo redactado' }],
    });
    const next = auditWithPrefill(state, {
      audit: {
        sample: { transactionRefs: ['FAC-0001', 'FAC-0002'] },
        exceptions: [{ transactionRef: 'FAC-0002', deviationType: 'DUPLICATE_PAYMENT' }],
      },
    });
    expect(next?.sample).toMatchObject({
      method: 'RANDOM',
      size: '25',
      justification: 'Porque sí',
      transactionRefs: ['FAC-0001', 'FAC-0002'],
    });
    expect(next?.exceptions.map((row) => row.deviationType)).toEqual(['DUPLICATE_PAYMENT']);
    expect(next?.findings[0]?.condition).toBe('Hallazgo redactado');
  });
});
