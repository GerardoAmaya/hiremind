import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  addAccountingAnswerSheets,
  addAuditAnswerSheets,
  ANSWER_SHEETS,
  readCasePrefill,
} from './case-answer-sheets.js';

async function workbook(fill: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Datos').addRow(['algo']);
  fill(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function setRow(ws: ExcelJS.Worksheet | undefined, row: number, values: ExcelJS.CellValue[]): void {
  if (ws === undefined) throw new Error('missing answer sheet');
  ws.getRow(row).values = values;
}

describe('case answer sheets', () => {
  it('reads the accounting answers the candidate wrote in the workbook', async () => {
    const bytes = await workbook((wb) => {
      addAccountingAnswerSheets(wb, 'es');
      const recon = wb.getWorksheet(ANSWER_SHEETS.reconciliation.es);
      setRow(recon, 2, ['bk-0012', 'Comisión bancaria', 35.5]);
      // Etiqueta en inglés, sin tilde y con espacios de más; monto como texto con separadores.
      setRow(recon, 3, ['LB-0040', '  deposit in transit ', '1,250.00']);
      // Tipo desconocido: la fila llega, pero sin tipo (el candidato lo elige en la página).
      setRow(recon, 4, ['LB-0041', 'otra cosa', { formula: 'A1*2', result: 80.126 }]);
      const entries = wb.getWorksheet(ANSWER_SHEETS.entries.es);
      setRow(entries, 2, ['6105 Comisiones bancarias', 35.5, null, 'Comisión de marzo']);
      setRow(entries, 3, ['1105', null, 35.5]);
    });
    expect(await readCasePrefill(bytes)).toEqual({
      accounting: {
        reconciliationItems: [
          { transactionRef: 'BK-0012', kind: 'BANK_FEE', amount: 35.5 },
          { transactionRef: 'LB-0040', kind: 'DEPOSIT_IN_TRANSIT', amount: 1250 },
          { transactionRef: 'LB-0041', amount: 80.13 },
        ],
        adjustingEntries: [
          { account: '6105 Comisiones bancarias', debit: 35.5, memo: 'Comisión de marzo' },
          { account: '1105', credit: 35.5 },
        ],
      },
    });
  });

  it('reads the audit sample and exceptions, without duplicate sample refs', async () => {
    const bytes = await workbook((wb) => {
      addAuditAnswerSheets(wb, 'en');
      const sample = wb.getWorksheet(ANSWER_SHEETS.sample.en);
      setRow(sample, 2, ['FAC-0001']);
      setRow(sample, 3, ['fac-0002']);
      setRow(sample, 4, ['FAC-0001']);
      const exceptions = wb.getWorksheet(ANSWER_SHEETS.exceptions.en);
      setRow(exceptions, 2, ['FAC-0002', 'Duplicate payment']);
      setRow(exceptions, 3, ['FAC-0007', 'SPLIT_INVOICE']);
    });
    expect(await readCasePrefill(bytes)).toEqual({
      audit: {
        sample: { transactionRefs: ['FAC-0001', 'FAC-0002'] },
        exceptions: [
          { transactionRef: 'FAC-0002', deviationType: 'DUPLICATE_PAYMENT' },
          { transactionRef: 'FAC-0007', deviationType: 'SPLIT_INVOICE' },
        ],
      },
    });
  });

  it('returns nothing when the answer sheets are empty, missing or the file is not a workbook', async () => {
    const empty = await workbook((wb) => {
      addAccountingAnswerSheets(wb, 'es');
    });
    expect(await readCasePrefill(empty)).toBeNull();
    const without = await workbook(() => undefined);
    expect(await readCasePrefill(without)).toBeNull();
    expect(await readCasePrefill(Buffer.from('not a zip at all, just text'))).toBeNull();
  });

  it('ignores rows beyond the sheet limit and oversized text', async () => {
    const bytes = await workbook((wb) => {
      addAccountingAnswerSheets(wb, 'es');
      const entries = wb.getWorksheet(ANSWER_SHEETS.entries.es);
      for (let row = 2; row <= 80; row += 1) {
        setRow(entries, row, ['x'.repeat(500), 1, null, 'm'.repeat(900)]);
      }
    });
    const prefill = await readCasePrefill(bytes);
    expect(prefill?.accounting?.adjustingEntries).toHaveLength(40);
    expect(prefill?.accounting?.adjustingEntries?.[0]?.account).toHaveLength(120);
    expect(prefill?.accounting?.adjustingEntries?.[0]?.memo).toHaveLength(300);
  });
});
