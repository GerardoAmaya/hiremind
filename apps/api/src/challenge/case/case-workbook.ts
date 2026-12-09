import ExcelJS from 'exceljs';
import type { GeneratedAccountingCase, GeneratedAuditCase, Language } from '@hiremind/shared';
import type { AccountingDataset } from './accounting-dataset.js';
import type { AuditDataset } from './audit-dataset.js';
import {
  addAccountingAnswerSheets,
  addAuditAnswerSheets,
  ANSWER_SHEETS,
} from './case-answer-sheets.js';
import { toUnits } from './prng.js';

/**
 * Excel del candidato (F4.5b), armado con exceljs (sin el paquete `xlsx`, que tiene
 * vulnerabilidades conocidas). Hojas de datos con filtros y encabezado fijo, más una hoja de
 * instrucciones. Nunca lleva la clave, los errores sembrados ni fórmulas que delaten diferencias.
 */

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const MONEY = '#,##0.00';
const DATE = 'yyyy-mm-dd';

type Column = { header: string; key: string; width: number; style?: Partial<ExcelJS.Style> };

const L = {
  es: {
    instructions: 'Instrucciones',
    task: 'Tarea',
    howTo: 'Cómo responder',
    columns: 'Columnas',
    company: 'Empresa',
    period: 'Periodo',
    currency: 'Moneda',
    accounting: {
      bank: 'Extracto bancario',
      book: 'Libro de bancos',
      chart: 'Catálogo de cuentas',
      opening: 'Saldos iniciales',
      bankCols: ['ID', 'Fecha', 'Documento', 'Descripción', 'Cargos', 'Abonos', 'Saldo'],
      bookCols: [
        'ID',
        'Fecha',
        'Documento',
        'Concepto',
        'Tercero',
        'Cuenta contrapartida',
        'Debe',
        'Haber',
        'Saldo',
      ],
      chartCols: ['Código', 'Cuenta', 'Tipo'],
      openingCols: ['Código', 'Cuenta', 'Lado', 'Monto'],
      howTo: [
        'Cada línea tiene un ID único: BK-#### en el extracto bancario y LB-#### en el libro de bancos.',
        'En la plataforma, registra cada partida de conciliación con el ID de la línea que la origina, su tipo y su monto (en una diferencia de registro, el monto de la diferencia).',
        'Registra los asientos de ajuste línea por línea: código de cuenta del catálogo, Debe o Haber.',
        'Trabaja en tu propio Excel (fórmulas, BUSCARX, tablas dinámicas) y súbelo como evidencia: se valora el método.',
        `Opcional: escribe tus partidas en la hoja "${ANSWER_SHEETS.reconciliation.es}" y tus asientos en "${ANSWER_SHEETS.entries.es}". Al subir el archivo, la plataforma rellena el formulario con ellas para que solo revises y entregues.`,
      ],
    },
    audit: {
      transactions: 'Transacciones',
      vendors: 'Proveedores',
      users: 'Usuarios',
      rcm: 'RCM',
      policy: 'Política',
      txCols: [
        'ID',
        'Proveedor ID',
        'Proveedor',
        'N.º factura',
        'Fecha factura',
        'Monto',
        'OC',
        'Fecha OC',
        'Recepción',
        'Fecha recepción',
        'Registrada por',
        'Aprobada por',
        'Fecha aprobación',
        'Pago',
        'Fecha pago',
        'Liberado por',
      ],
      vendorCols: ['ID', 'Nombre', 'Categoría', 'Plazo (días)', 'Creado por', 'Fecha de alta'],
      userCols: ['ID', 'Nombre', 'Rol', 'Límite de aprobación'],
      rcmCols: ['Control', 'Riesgo', 'Control', 'Dueño', 'Frecuencia', 'Tipo', 'Naturaleza'],
      poAbove: 'Orden de compra obligatoria para facturas mayores a',
      tiers: 'Niveles de aprobación',
      howTo: [
        'Cada transacción tiene un ID único FAC-####: úsalo en la muestra y en las excepciones.',
        'Define tu muestra (método, tamaño y justificación) y prueba los controles de la RCM.',
        'Reporta cada excepción con el ID de la transacción y el tipo de desviación; redacta hallazgos con condición, criterio, causa, efecto, recomendación y riesgo.',
        'Trabaja en tu propio Excel (filtros, tablas dinámicas, fórmulas) y súbelo como evidencia: se valora el método.',
        `Opcional: escribe los ID de tu muestra en la hoja "${ANSWER_SHEETS.sample.es}" y tus excepciones en "${ANSWER_SHEETS.exceptions.es}". Al subir el archivo, la plataforma rellena el formulario con ellas para que solo revises y entregues.`,
      ],
    },
  },
  en: {
    instructions: 'Instructions',
    task: 'Task',
    howTo: 'How to answer',
    columns: 'Columns',
    company: 'Company',
    period: 'Period',
    currency: 'Currency',
    accounting: {
      bank: 'Bank statement',
      book: 'Cash book',
      chart: 'Chart of accounts',
      opening: 'Opening balances',
      bankCols: ['ID', 'Date', 'Document', 'Description', 'Withdrawals', 'Deposits', 'Balance'],
      bookCols: [
        'ID',
        'Date',
        'Document',
        'Concept',
        'Counterparty',
        'Contra account',
        'Debit',
        'Credit',
        'Balance',
      ],
      chartCols: ['Code', 'Account', 'Type'],
      openingCols: ['Code', 'Account', 'Side', 'Amount'],
      howTo: [
        'Every line has a unique ID: BK-#### in the bank statement and LB-#### in the cash book.',
        'In the platform, record each reconciling item with the ID of the line that causes it, its type and its amount (for a recording error, the amount of the difference).',
        'Record the adjusting entries line by line: account code from the chart, debit or credit.',
        'Work in your own Excel (formulas, XLOOKUP, pivot tables) and upload it as evidence: the method counts.',
        `Optional: write your reconciling items in the "${ANSWER_SHEETS.reconciliation.en}" sheet and your entries in "${ANSWER_SHEETS.entries.en}". When you upload the file, the platform fills the form with them so you only review and submit.`,
      ],
    },
    audit: {
      transactions: 'Transactions',
      vendors: 'Vendors',
      users: 'Users',
      rcm: 'RCM',
      policy: 'Policy',
      txCols: [
        'ID',
        'Vendor ID',
        'Vendor',
        'Invoice no.',
        'Invoice date',
        'Amount',
        'PO',
        'PO date',
        'Receipt',
        'Receipt date',
        'Entered by',
        'Approved by',
        'Approval date',
        'Payment',
        'Payment date',
        'Released by',
      ],
      vendorCols: ['ID', 'Name', 'Category', 'Terms (days)', 'Created by', 'Created on'],
      userCols: ['ID', 'Name', 'Role', 'Approval limit'],
      rcmCols: ['Control', 'Risk', 'Control', 'Owner', 'Frequency', 'Type', 'Nature'],
      poAbove: 'Purchase order required for invoices above',
      tiers: 'Approval tiers',
      howTo: [
        'Every transaction has a unique ID FAC-####: use it in the sample and the exceptions.',
        'Define your sample (method, size and rationale) and test the RCM controls.',
        'Report each exception with the transaction ID and the deviation type; write findings with condition, criteria, cause, effect, recommendation and risk.',
        'Work in your own Excel (filters, pivot tables, formulas) and upload it as evidence: the method counts.',
        `Optional: write your sample IDs in the "${ANSWER_SHEETS.sample.en}" sheet and your exceptions in "${ANSWER_SHEETS.exceptions.en}". When you upload the file, the platform fills the form with them so you only review and submit.`,
      ],
    },
  },
} as const;

const asDate = (iso: string | null) => (iso === null ? null : new Date(`${iso}T00:00:00Z`));

function newWorkbook(isoDate: string): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HireMind';
  // Fechas fijas: el mismo caso produce el mismo contenido.
  wb.created = new Date(`${isoDate}T00:00:00Z`);
  wb.modified = wb.created;
  return wb;
}

function dataSheet(
  wb: ExcelJS.Workbook,
  name: string,
  headers: readonly string[],
  widths: readonly number[],
  formats: Record<number, string>,
  rows: readonly (readonly (string | number | Date | null)[])[],
): void {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  const columns: Column[] = headers.map((header, i) => ({
    header,
    key: `c${String(i)}`,
    width: widths[i] ?? 14,
    ...(formats[i] === undefined ? {} : { style: { numFmt: formats[i] } }),
  }));
  ws.columns = columns;
  ws.getRow(1).font = { bold: true };
  for (const row of rows) ws.addRow([...row]);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
}

function instructionsSheet(
  wb: ExcelJS.Workbook,
  language: Language,
  info: {
    title: string;
    company: string;
    period: string;
    currency: string;
    task: string;
    howTo: readonly string[];
  },
): void {
  const t = L[language];
  const ws = wb.addWorksheet(t.instructions);
  ws.columns = [{ width: 22 }, { width: 110 }];
  const add = (label: string, value: string, bold = false) => {
    const row = ws.addRow([label, value]);
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    if (bold) row.font = { bold: true };
  };
  add(info.title, '', true);
  add(t.company, info.company);
  add(t.period, info.period);
  add(t.currency, info.currency);
  add(t.task, info.task);
  ws.addRow([]);
  add(t.howTo, '', true);
  info.howTo.forEach((line, i) => {
    add(String(i + 1), line);
  });
}

/** Excel de contabilidad: extracto, libro, catálogo, saldos iniciales e instrucciones. */
export async function buildAccountingWorkbook(
  scenario: GeneratedAccountingCase,
  dataset: AccountingDataset,
  language: Language,
): Promise<Buffer> {
  const t = L[language];
  const a = t.accounting;
  const wb = newWorkbook(`${scenario.periodMonth}-01`);
  instructionsSheet(wb, language, {
    title: scenario.title,
    company: `${scenario.company.name} · ${scenario.bank.name} ${scenario.bank.accountLabel}`,
    period: scenario.periodMonth,
    currency: scenario.currency,
    task: scenario.task,
    howTo: a.howTo,
  });
  dataSheet(
    wb,
    a.bank,
    a.bankCols,
    [10, 12, 14, 44, 14, 14, 16],
    { 1: DATE, 4: MONEY, 5: MONEY, 6: MONEY },
    dataset.bank.map((l) => [
      l.ref,
      asDate(l.date),
      l.document,
      l.description,
      l.debit === 0 ? null : toUnits(l.debit),
      l.credit === 0 ? null : toUnits(l.credit),
      toUnits(l.balance),
    ]),
  );
  dataSheet(
    wb,
    a.book,
    a.bookCols,
    [10, 12, 14, 36, 32, 20, 14, 14, 16],
    { 1: DATE, 6: MONEY, 7: MONEY, 8: MONEY },
    dataset.book.map((l) => [
      l.ref,
      asDate(l.date),
      l.document,
      l.concept,
      l.counterparty,
      l.account,
      l.debit === 0 ? null : toUnits(l.debit),
      l.credit === 0 ? null : toUnits(l.credit),
      toUnits(l.balance),
    ]),
  );
  dataSheet(
    wb,
    a.chart,
    a.chartCols,
    [12, 40, 14],
    {},
    scenario.chartOfAccounts.map((c) => [c.code, c.name, c.type]),
  );
  const names = new Map(scenario.chartOfAccounts.map((c) => [c.code, c.name]));
  dataSheet(
    wb,
    a.opening,
    a.openingCols,
    [12, 40, 10, 16],
    { 3: MONEY },
    scenario.openingBalances.map((b) => [
      b.accountCode,
      names.get(b.accountCode) ?? '',
      b.side,
      b.amount,
    ]),
  );
  addAccountingAnswerSheets(wb, language);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Excel de auditoría: transacciones, proveedores, usuarios, RCM, política e instrucciones. */
export async function buildAuditWorkbook(
  scenario: GeneratedAuditCase,
  dataset: AuditDataset,
  language: Language,
): Promise<Buffer> {
  const t = L[language];
  const a = t.audit;
  const wb = newWorkbook(scenario.periodStart);
  instructionsSheet(wb, language, {
    title: scenario.title,
    company: scenario.company.name,
    period: `${scenario.periodStart} – ${scenario.periodEnd}`,
    currency: scenario.currency,
    task: scenario.task,
    howTo: a.howTo,
  });
  dataSheet(
    wb,
    a.transactions,
    a.txCols,
    [11, 11, 30, 13, 13, 14, 11, 12, 11, 13, 12, 12, 13, 11, 12, 12],
    { 4: DATE, 5: MONEY, 7: DATE, 9: DATE, 12: DATE, 14: DATE },
    dataset.transactions.map((x) => [
      x.ref,
      x.vendorId,
      x.vendorName,
      x.invoiceNumber,
      asDate(x.invoiceDate),
      toUnits(x.amount),
      x.poNumber,
      asDate(x.poDate),
      x.receiptId,
      asDate(x.receiptDate),
      x.enteredBy,
      x.approvedBy,
      asDate(x.approvalDate),
      x.paymentId,
      asDate(x.paymentDate),
      x.releasedBy,
    ]),
  );
  dataSheet(
    wb,
    a.vendors,
    a.vendorCols,
    [10, 34, 20, 12, 12, 13],
    { 5: DATE },
    dataset.vendors.map((v) => [
      v.vendorId,
      v.name,
      v.category,
      v.paymentTermsDays,
      v.createdBy,
      asDate(v.createdAt),
    ]),
  );
  dataSheet(
    wb,
    a.users,
    a.userCols,
    [10, 28, 16, 18],
    { 3: MONEY },
    scenario.users.map((u) => [u.userId, u.name, u.role, u.approvalLimit]),
  );
  dataSheet(
    wb,
    a.rcm,
    a.rcmCols,
    [10, 50, 60, 24, 16, 14, 14],
    {},
    scenario.rcm.map((r) => [
      r.controlId,
      r.risk,
      r.control,
      r.owner,
      r.frequency,
      r.type,
      r.nature,
    ]),
  );
  const policy = wb.addWorksheet(a.policy);
  policy.columns = [{ width: 50 }, { width: 30 }];
  policy.addRow([a.poAbove, scenario.approvalPolicy.poRequiredAbove]).getCell(2).numFmt = MONEY;
  policy.addRow([]);
  policy.addRow([a.tiers]).font = { bold: true };
  for (const tier of scenario.approvalPolicy.tiers) {
    policy.addRow([tier.approverRole, tier.upTo]).getCell(2).numFmt = MONEY;
  }
  policy.addRow([]);
  for (const note of scenario.approvalPolicy.notes) policy.addRow([note]);
  addAuditAnswerSheets(wb, language);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
