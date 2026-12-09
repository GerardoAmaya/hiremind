import ExcelJS from 'exceljs';
import {
  accountingErrorTypeSchema,
  auditDeviationTypeSchema,
  casePrefillSchema,
  type AccountingErrorType,
  type AuditDeviationType,
  type CasePrefill,
  type Language,
} from '@hiremind/shared';
import { readZipDirectory } from './xlsx-evidence.js';

/**
 * Hojas de respuestas del Excel del candidato (CASE). El libro que descarga trae dos hojas con
 * columnas fijas; si las llena y sube el archivo, la API lee SOLO esas hojas y devuelve un
 * borrador para rellenar el formulario. El candidato lo revisa y entrega: la calificación sigue
 * saliendo del formulario, nunca directo del Excel.
 *
 * Lectura acotada: el zip ya pasó `inspectEvidence` (sin macros, sin bombas), aquí se exige además
 * un tamaño descomprimido pequeño, solo se miran valores (de una fórmula, su resultado en caché) y
 * todo lo leído se recorta y se valida con Zod. Si algo no cuadra, no hay prellenado (nunca error).
 */

export const ANSWER_SHEETS = {
  reconciliation: { es: 'Resp Conciliacion', en: 'Ans Reconciliation' },
  entries: { es: 'Resp Asientos', en: 'Ans Entries' },
  sample: { es: 'Resp Muestra', en: 'Ans Sample' },
  exceptions: { es: 'Resp Excepciones', en: 'Ans Exceptions' },
} as const;
type SheetKey = keyof typeof ANSWER_SHEETS;

const HEADERS: Record<SheetKey, Record<Language, readonly string[]>> = {
  reconciliation: {
    es: ['ID de la línea (BK-#### o LB-####)', 'Tipo de partida', 'Monto'],
    en: ['Line ID (BK-#### or LB-####)', 'Item type', 'Amount'],
  },
  entries: {
    es: ['Cuenta (código del catálogo)', 'Debe', 'Haber', 'Glosa'],
    en: ['Account (code from the chart)', 'Debit', 'Credit', 'Memo'],
  },
  sample: {
    es: ['ID de la transacción de tu muestra (FAC-####)'],
    en: ['Transaction ID in your sample (FAC-####)'],
  },
  exceptions: {
    es: ['ID de la transacción (FAC-####)', 'Tipo de desviación'],
    en: ['Transaction ID (FAC-####)', 'Deviation type'],
  },
};

/** Mismas etiquetas que el formulario de la plataforma (messages/es.json y en.json). */
export const ACCOUNTING_KIND_LABELS: Record<Language, Record<AccountingErrorType, string>> = {
  es: {
    OUTSTANDING_CHECK: 'Cheque en tránsito',
    DEPOSIT_IN_TRANSIT: 'Depósito en tránsito',
    BANK_FEE: 'Comisión bancaria',
    INTEREST_INCOME: 'Interés ganado',
    DUPLICATE_ENTRY: 'Registro duplicado',
    TRANSPOSITION: 'Transposición',
  },
  en: {
    OUTSTANDING_CHECK: 'Outstanding check',
    DEPOSIT_IN_TRANSIT: 'Deposit in transit',
    BANK_FEE: 'Bank fee',
    INTEREST_INCOME: 'Interest income',
    DUPLICATE_ENTRY: 'Duplicate entry',
    TRANSPOSITION: 'Transposition',
  },
};

export const AUDIT_DEVIATION_LABELS: Record<Language, Record<AuditDeviationType, string>> = {
  es: {
    INVOICE_WITHOUT_PO: 'Factura sin orden de compra',
    DUPLICATE_PAYMENT: 'Pago duplicado',
    APPROVAL_ABOVE_LIMIT: 'Aprobación sobre el límite',
    SOD_VENDOR_APPROVAL: 'SoD: quien creó al proveedor aprobó',
    PAYMENT_BEFORE_RECEIPT: 'Pago antes de la recepción',
    SPLIT_INVOICE: 'Factura fraccionada',
  },
  en: {
    INVOICE_WITHOUT_PO: 'Invoice without PO',
    DUPLICATE_PAYMENT: 'Duplicate payment',
    APPROVAL_ABOVE_LIMIT: 'Approval above limit',
    SOD_VENDOR_APPROVAL: 'SoD: vendor creator approved',
    PAYMENT_BEFORE_RECEIPT: 'Payment before receipt',
    SPLIT_INVOICE: 'Split invoice',
  },
};

const MONEY = '#,##0.00';
/** Filas de respuesta que trae cada hoja (y tope de lo que se lee de vuelta). */
const ROWS: Record<SheetKey, number> = {
  reconciliation: 40,
  entries: 40,
  sample: 500,
  exceptions: 60,
};

function answerSheet(
  wb: ExcelJS.Workbook,
  key: SheetKey,
  language: Language,
  widths: readonly number[],
  options: { money?: readonly number[]; list?: { column: number; values: readonly string[] } } = {},
): void {
  const ws = wb.addWorksheet(ANSWER_SHEETS[key][language], {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  ws.columns = HEADERS[key][language].map((header, i) => ({ header, width: widths[i] ?? 18 }));
  ws.getRow(1).font = { bold: true };
  for (const column of options.money ?? []) ws.getColumn(column).numFmt = MONEY;
  const list = options.list;
  if (list !== undefined) {
    // Lista desplegable con las mismas etiquetas del formulario (sin comas dentro de una etiqueta).
    const formula = `"${list.values.join(',')}"`;
    for (let row = 2; row <= ROWS[key] + 1; row += 1) {
      ws.getCell(row, list.column).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [formula],
      };
    }
  }
}

/** Hojas de respuestas de contabilidad: partidas de conciliación y asientos de ajuste. */
export function addAccountingAnswerSheets(wb: ExcelJS.Workbook, language: Language): void {
  answerSheet(wb, 'reconciliation', language, [34, 26, 16], {
    money: [3],
    list: { column: 2, values: Object.values(ACCOUNTING_KIND_LABELS[language]) },
  });
  answerSheet(wb, 'entries', language, [34, 16, 16, 50], { money: [2, 3] });
}

/** Hojas de respuestas de auditoría: transacciones de la muestra y excepciones. */
export function addAuditAnswerSheets(wb: ExcelJS.Workbook, language: Language): void {
  answerSheet(wb, 'sample', language, [44]);
  answerSheet(wb, 'exceptions', language, [34, 40], {
    list: { column: 2, values: Object.values(AUDIT_DEVIATION_LABELS[language]) },
  });
}

// ---------------------------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------------------------

/** Por encima de esto no se intenta leer: un libro de trabajo normal pesa mucho menos. */
const PREFILL_MAX_UNCOMPRESSED = 20 * 1024 * 1024;

const fold = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Valor de una celda como texto plano (de una fórmula, su resultado en caché). */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean' || value instanceof Date) return '';
  if ('richText' in value)
    return value.richText
      .map((run) => run.text)
      .join('')
      .trim();
  if ('result' in value) return cellText(value.result);
  if ('text' in value && typeof value.text === 'string') return value.text.trim();
  return '';
}

/** Monto no negativo con dos decimales; undefined si la celda no es un número utilizable. */
function cellAmount(value: ExcelJS.CellValue): number | undefined {
  let n: number;
  if (typeof value === 'number') n = value;
  else if (value !== null && typeof value === 'object' && 'result' in value) {
    return cellAmount(value.result);
  } else {
    const text = cellText(value).replace(/[^\d.,-]/g, '');
    if (text === '') return undefined;
    // "1,234.56" o "1.234,56": el último separador es el decimal.
    const decimal = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
    const digits =
      decimal === -1 || text.length - decimal - 1 > 2
        ? text.replace(/[.,]/g, '')
        : `${text.slice(0, decimal).replace(/[.,]/g, '')}.${text.slice(decimal + 1)}`;
    n = Number(digits);
  }
  if (!Number.isFinite(n)) return undefined;
  const rounded = Math.round(Math.abs(n) * 100) / 100;
  return rounded <= 1_000_000_000 ? rounded : undefined;
}

function enumFromLabel<T extends string>(
  text: string,
  options: readonly T[],
  labels: Record<Language, Record<T, string>>,
): T | undefined {
  const wanted = fold(text);
  if (wanted === '') return undefined;
  return options.find(
    (option) =>
      fold(option) === wanted ||
      fold(option.replace(/_/g, ' ')) === wanted ||
      fold(labels.es[option]) === wanted ||
      fold(labels.en[option]) === wanted,
  );
}

function findSheet(wb: ExcelJS.Workbook, key: SheetKey): ExcelJS.Worksheet | undefined {
  const names = Object.values(ANSWER_SHEETS[key]).map(fold);
  return wb.worksheets.find((ws) => names.includes(fold(ws.name)));
}

/** Filas con algo escrito (sin el encabezado), hasta el tope de la hoja. */
function rowsOf(ws: ExcelJS.Worksheet, key: SheetKey, columns: number): ExcelJS.CellValue[][] {
  const rows: ExcelJS.CellValue[][] = [];
  const last = Math.min(ws.rowCount, ROWS[key] + 1);
  for (let r = 2; r <= last; r += 1) {
    const row = ws.getRow(r);
    const cells = Array.from({ length: columns }, (_, i) => row.getCell(i + 1).value);
    if (cells.some((cell) => cellText(cell) !== '')) rows.push(cells);
  }
  return rows;
}

/**
 * Lee las hojas de respuestas del Excel subido. Devuelve null si el libro no las trae, están
 * vacías o no se puede leer con seguridad. Nunca lanza: el prellenado es una ayuda opcional.
 */
export async function readCasePrefill(bytes: Buffer): Promise<CasePrefill | null> {
  try {
    const total = readZipDirectory(bytes).reduce((sum, e) => sum + e.uncompressedSize, 0);
    if (total > PREFILL_MAX_UNCOMPRESSED) return null;
    const wb = new ExcelJS.Workbook();
    // exceljs tipa Buffer de forma distinta al de Node 22+: mismo contenido.
    await wb.xlsx.load(bytes as unknown as ExcelJS.Buffer);

    const prefill: CasePrefill = {};
    const recon = findSheet(wb, 'reconciliation');
    const entries = findSheet(wb, 'entries');
    if (recon !== undefined || entries !== undefined) {
      const reconciliationItems = (recon ? rowsOf(recon, 'reconciliation', 3) : []).map((row) => {
        const kind = enumFromLabel(
          cellText(row[1]),
          accountingErrorTypeSchema.options,
          ACCOUNTING_KIND_LABELS,
        );
        const amount = cellAmount(row[2]);
        return {
          transactionRef: cellText(row[0]).toUpperCase().slice(0, 20),
          ...(kind === undefined ? {} : { kind }),
          ...(amount === undefined ? {} : { amount }),
        };
      });
      const adjustingEntries = (entries ? rowsOf(entries, 'entries', 4) : []).map((row) => {
        const debit = cellAmount(row[1]);
        const credit = cellAmount(row[2]);
        const memo = cellText(row[3]).slice(0, 300);
        return {
          account: cellText(row[0]).slice(0, 120),
          ...(debit === undefined ? {} : { debit }),
          ...(credit === undefined ? {} : { credit }),
          ...(memo === '' ? {} : { memo }),
        };
      });
      if (reconciliationItems.length > 0 || adjustingEntries.length > 0) {
        prefill.accounting = { reconciliationItems, adjustingEntries };
      }
    }

    const sample = findSheet(wb, 'sample');
    const exceptions = findSheet(wb, 'exceptions');
    if (sample !== undefined || exceptions !== undefined) {
      const refs = (sample ? rowsOf(sample, 'sample', 1) : [])
        .map((row) => cellText(row[0]).toUpperCase().slice(0, 20))
        .filter((ref) => ref !== '');
      const transactionRefs = [...new Set(refs)];
      const rows = (exceptions ? rowsOf(exceptions, 'exceptions', 2) : []).map((row) => {
        const deviationType = enumFromLabel(
          cellText(row[1]),
          auditDeviationTypeSchema.options,
          AUDIT_DEVIATION_LABELS,
        );
        return {
          transactionRef: cellText(row[0]).toUpperCase().slice(0, 20),
          ...(deviationType === undefined ? {} : { deviationType }),
        };
      });
      if (transactionRefs.length > 0 || rows.length > 0) {
        prefill.audit = { sample: { transactionRefs }, exceptions: rows };
      }
    }

    if (prefill.accounting === undefined && prefill.audit === undefined) return null;
    const parsed = casePrefillSchema.safeParse(prefill);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
