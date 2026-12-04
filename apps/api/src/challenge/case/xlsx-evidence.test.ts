import { describe, expect, it } from 'vitest';
import { ApiError } from '../../common/api-error.js';
import { buildZip, macroXlsx, minimalXlsx } from '../../test/zip-fixtures.js';
import { countCells, inspectEvidence, isSafeEntryName } from './xlsx-evidence.js';

/** Estado HTTP del error controlado que lanza `fn`. */
function statusOf(fn: () => unknown): number {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) return error.getStatus();
    throw error;
  }
  throw new Error('expected an ApiError');
}

describe('inspectEvidence', () => {
  it('reads method signals from a valid workbook', () => {
    const signals = inspectEvidence(minimalXlsx(), 'trabajo.xlsx');
    expect(signals).toEqual({
      sheetCount: 1,
      formulaCells: 2,
      valueCells: 3,
      formulaRatio: 0.4,
      pivotTables: 0,
      tables: 0,
      externalLinks: 0,
    });
  });

  it('counts tables, pivot tables and external links', () => {
    const signals = inspectEvidence(
      minimalXlsx([
        { name: 'xl/tables/table1.xml', data: '<table/>' },
        { name: 'xl/pivotTables/pivotTable1.xml', data: '<pivot/>' },
        { name: 'xl/externalLinks/externalLink1.xml', data: '<link/>' },
      ]),
      'TRABAJO.XLSX',
    );
    expect(signals).toMatchObject({ tables: 1, pivotTables: 1, externalLinks: 1 });
  });

  it('rejects a .xlsm file even if its content is a plain workbook', () => {
    expect(statusOf(() => inspectEvidence(minimalXlsx(), 'trabajo.xlsm'))).toBe(415);
  });

  it('rejects macros hidden inside a .xlsx', () => {
    expect(statusOf(() => inspectEvidence(macroXlsx(), 'trabajo.xlsx'))).toBe(415);
    const activeX = minimalXlsx([{ name: 'xl/activeX/activeX1.xml', data: '<ax/>' }]);
    expect(statusOf(() => inspectEvidence(activeX, 'trabajo.xlsx'))).toBe(415);
  });

  it('rejects a renamed non-xlsx file (bad magic bytes)', () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n'.repeat(4));
    expect(statusOf(() => inspectEvidence(pdf, 'trabajo.xlsx'))).toBe(415);
  });

  it('rejects a zip that is not a workbook', () => {
    const zip = buildZip([{ name: 'readme.txt', data: 'hola' }]);
    expect(statusOf(() => inspectEvidence(zip, 'trabajo.xlsx'))).toBe(415);
  });

  it('rejects files over the size limit with 413', () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1);
    expect(statusOf(() => inspectEvidence(big, 'trabajo.xlsx'))).toBe(413);
  });

  it('rejects a zip bomb by compression ratio', () => {
    const bomb = minimalXlsx([{ name: 'xl/media/bomb.bin', data: Buffer.alloc(8 * 1024 * 1024) }]);
    expect(bomb.length).toBeLessThan(100_000);
    expect(statusOf(() => inspectEvidence(bomb, 'trabajo.xlsx'))).toBe(415);
  });

  it('rejects entries that lie about their uncompressed size', () => {
    const lying = buildZip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'xl/workbook.xml', data: '<workbook/>' },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: '<c r="A1"><v>1</v></c>'.repeat(200),
        declaredSize: 10,
      },
    ]);
    expect(statusOf(() => inspectEvidence(lying, 'trabajo.xlsx'))).toBe(415);
  });

  it('rejects path traversal and absolute entry names', () => {
    for (const name of [
      '../evil.xml',
      'xl/../../evil.xml',
      '/etc/passwd',
      'C:/evil.xml',
      'xl\\evil.xml',
    ]) {
      const zip = minimalXlsx([{ name, data: 'x' }]);
      expect(statusOf(() => inspectEvidence(zip, 'trabajo.xlsx'))).toBe(415);
    }
  });

  it('rejects too many entries', () => {
    const many = minimalXlsx(
      Array.from({ length: 1_001 }, (_, i) => ({
        name: `xl/media/f${String(i)}.bin`,
        data: 'x',
        store: true,
      })),
    );
    expect(statusOf(() => inspectEvidence(many, 'trabajo.xlsx'))).toBe(415);
  });

  it('rejects duplicated entries', () => {
    const dup = minimalXlsx([{ name: 'xl/workbook.xml', data: '<workbook/>' }]);
    expect(statusOf(() => inspectEvidence(dup, 'trabajo.xlsx'))).toBe(415);
  });
});

describe('helpers', () => {
  it('isSafeEntryName', () => {
    expect(isSafeEntryName('xl/worksheets/sheet1.xml')).toBe(true);
    expect(isSafeEntryName('[Content_Types].xml')).toBe(true);
    expect(isSafeEntryName('./xl/a.xml')).toBe(false);
    expect(isSafeEntryName('')).toBe(false);
    expect(isSafeEntryName('a'.repeat(256))).toBe(false);
  });

  it('countCells tells formulas from values and skips empty cells', () => {
    expect(
      countCells('<c r="A1"><f>SUM(B1:B2)</f><v>3</v></c><c r="B1"><v>1</v></c><c r="C1"/>'),
    ).toEqual({
      formulas: 1,
      values: 1,
    });
    expect(countCells('<c r="A1" t="inlineStr"><is><t>x</t></is></c>')).toEqual({
      formulas: 0,
      values: 1,
    });
  });
});
