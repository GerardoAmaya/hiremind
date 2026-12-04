import ExcelJS from 'exceljs';
import {
  accountingCaseAnswersSchema,
  auditCaseAnswersSchema,
  type AccountingCaseAnswers,
  type AuditCaseAnswers,
} from '@hiremind/shared';
import { loadSampleAccountingCase, loadSampleAuditCase } from '../challenge-samples.js';
import { generateAccountingDataset, type AccountingDataset } from './accounting-dataset.js';
import { generateAuditDataset, type AuditDataset } from './audit-dataset.js';
import { FIXTURE_CASE_SEED } from './case-key.js';
import { toUnits } from './prng.js';

/**
 * Soluciones de candidato para los CASE de muestra (modo fixture, semilla FIXTURE_CASE_SEED):
 * respuestas que validan contra los esquemas de entrega y sacan 100 con `scoreCaseAnswers`, y un
 * Excel de trabajo con fórmulas (para probar la subida de evidencia y sus señales). Las escribe
 * `apps/api/scripts/case-demo-solutions.mjs` en demo-solutions/.
 */

export interface DemoSolution<T> {
  answers: T;
  workbook: Buffer;
}

const MONEY = '#,##0.00';

/** Respuestas de contabilidad derivadas de la clave del dataset de muestra. */
export function accountingDemoAnswers(
  dataset: AccountingDataset,
  accountNames: ReadonlyMap<string, string>,
): AccountingCaseAnswers {
  const { key } = dataset;
  const pending = key.reconciliationItems.filter((i) => i.side === 'BANK');
  return accountingCaseAnswersSchema.parse({
    reconciliationItems: key.reconciliationItems.map((i) => ({
      transactionRef: i.transactionRef,
      kind: i.kind,
      amount: i.amount,
    })),
    adjustingEntries: key.adjustingEntries.flatMap((entry) =>
      entry.lines.map((line) => ({
        account: `${line.account} ${accountNames.get(line.account) ?? ''}`.trim(),
        debit: line.debit,
        credit: line.credit,
        memo: entry.memo.slice(0, 300),
      })),
    ),
    note: [
      `Nota de efectivo (NIC 7). Al 31 de octubre de 2026 el saldo según el banco es de ${key.bankClosingBalance.toFixed(2)} USD`,
      `y el saldo según libros es de ${key.bookClosingBalance.toFixed(2)} USD. El saldo conciliado de efectivo es de`,
      `${key.adjustedBalance.toFixed(2)} USD. Las diferencias del lado del banco (${String(pending.length)} partidas:`,
      'cheques en circulación y depósitos en tránsito) no requieren asiento: se liquidarán en noviembre y se',
      'les dará seguimiento semanal. Las diferencias del lado de libros sí se ajustan: comisiones e intereses',
      'no registrados, un pago a proveedor registrado dos veces (se revierte contra cuentas por pagar) y un cobro',
      'con dígitos transpuestos (se corrige por la diferencia contra cuentas por cobrar), como corrección de',
      'errores del periodo corriente (NIC 8). Recomiendo activar en el sistema el bloqueo de documentos',
      'duplicados y que la conciliación se prepare dentro de los primeros cinco días hábiles del mes.',
    ].join(' '),
  });
}

/** Respuestas de auditoría: muestra sistemática más prueba sobre toda la población. */
export function auditDemoAnswers(dataset: AuditDataset): AuditCaseAnswers {
  const { key, transactions } = dataset;
  const step = 15;
  const systematic = transactions.filter((_, i) => i % step === 0).map((t) => t.ref);
  const flagged = key.deviations.map((d) => d.transactionRef);
  const refs = [...new Set([...systematic, ...flagged])].sort();
  return auditCaseAnswersSchema.parse({
    sample: {
      method: 'SYSTEMATIC',
      size: refs.length,
      justification:
        'Muestra sistemática de 1 de cada 15 facturas desde un inicio aleatorio, complementada con una prueba analítica sobre el 100% de la población (filtros y tablas dinámicas por proveedor, número de factura, fecha y aprobador). Las excepciones encontradas en la prueba analítica se agregaron a la muestra para su inspección.',
      transactionRefs: refs,
    },
    exceptions: key.deviations.flatMap((d) =>
      (d.type === 'SPLIT_INVOICE' ? d.acceptedRefs : [d.transactionRef]).map((ref) => ({
        transactionRef: ref,
        deviationType: d.type,
      })),
    ),
    findings: [
      {
        condition:
          'Se identificaron dos facturas pagadas dos veces (mismo proveedor, mismo número de factura y monto) con pagos separados por una semana.',
        criteria:
          'El control C-2 exige revisar facturas repetidas por proveedor y número antes de cada lote de pagos.',
        cause:
          'La revisión es manual y el ERP no bloquea números de factura repetidos por proveedor.',
        effect: 'Pagos en exceso que deben recuperarse y riesgo de pérdidas recurrentes.',
        recommendation:
          'Configurar en el ERP el bloqueo de facturas duplicadas y recuperar los pagos en exceso con los proveedores.',
        risk: 'HIGH',
      },
      {
        condition:
          'Un aprobador dio de alta a un proveedor y luego aprobó su factura; además, una compra se partió en varias facturas del mismo día para quedar bajo su límite.',
        criteria:
          'Los controles C-4 y C-6 prohíben aprobar facturas de un proveedor creado por uno mismo y fraccionar compras.',
        cause:
          'Los permisos del ERP permiten que aprobadores modifiquen el maestro de proveedores y no hay alerta de fraccionamiento.',
        effect: 'Riesgo de proveedores ficticios y de evasión de los niveles de autorización.',
        recommendation:
          'Quitar a los aprobadores el acceso al maestro de proveedores y activar una alerta de facturas del mismo proveedor y fecha.',
        risk: 'HIGH',
      },
      {
        condition:
          'Se encontraron una factura aprobada por encima del límite del aprobador, una factura sin orden de compra sobre el umbral y un pago liberado antes de la recepción.',
        criteria:
          'Los controles C-1, C-3 y C-5 exigen orden de compra, aprobación dentro del límite y recepción previa al pago.',
        cause:
          'Tesorería y cuentas por pagar no validan sistemáticamente la OC, el límite y la fecha de recepción antes de pagar.',
        effect: 'Pagos no autorizados o por bienes no recibidos.',
        recommendation:
          'Hacer obligatoria en el ERP la conciliación a tres vías y el límite de aprobación como bloqueo del pago.',
        risk: 'MEDIUM',
      },
    ],
  });
}

function sheetFromRows(
  wb: ExcelJS.Workbook,
  name: string,
  headers: string[],
  rows: (string | number | null)[][],
  table = false,
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name);
  if (table) {
    ws.addTable({
      name: name.replace(/[^A-Za-z]/g, ''),
      ref: 'A1',
      headerRow: true,
      columns: headers.map((h) => ({ name: h, filterButton: true })),
      rows,
    });
  } else {
    ws.addRow(headers).font = { bold: true };
    for (const r of rows) ws.addRow(r);
  }
  return ws;
}

/** Excel de trabajo de contabilidad: datos, cruce por documento con fórmulas y la conciliación. */
export async function accountingDemoWorkbook(dataset: AccountingDataset): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Candidato demo';
  sheetFromRows(
    wb,
    'Banco',
    ['ID', 'Fecha', 'Documento', 'Descripcion', 'Cargos', 'Abonos'],
    dataset.bank.map((l) => [
      l.ref,
      l.date,
      l.document,
      l.description,
      toUnits(l.debit),
      toUnits(l.credit),
    ]),
    true,
  );
  const book = sheetFromRows(
    wb,
    'Libro',
    [
      'ID',
      'Fecha',
      'Documento',
      'Concepto',
      'Debe',
      'Haber',
      'En banco',
      'Monto banco',
      'Diferencia',
    ],
    dataset.book.map((l) => [
      l.ref,
      l.date,
      l.document,
      l.concept,
      toUnits(l.debit),
      toUnits(l.credit),
      null,
      null,
      null,
    ]),
  );
  dataset.book.forEach((_, i) => {
    const r = i + 2;
    book.getCell(`G${String(r)}`).value = { formula: `COUNTIF(Banco!C:C,C${String(r)})` };
    book.getCell(`H${String(r)}`).value = {
      formula: `SUMIF(Banco!C:C,C${String(r)},Banco!F:F)-SUMIF(Banco!C:C,C${String(r)},Banco!E:E)`,
    };
    book.getCell(`I${String(r)}`).value = {
      formula: `H${String(r)}-(E${String(r)}-F${String(r)})`,
    };
  });
  const rec = wb.addWorksheet('Conciliacion');
  rec.addRow(['Concepto', 'Monto']).font = { bold: true };
  rec.addRow(['Saldo según banco', dataset.key.bankClosingBalance]);
  rec.addRow(['(+) Depósitos en tránsito', { formula: 'SUMIFS(Libro!E:E,Libro!G:G,0)' }]);
  rec.addRow(['(-) Cheques en circulación', { formula: 'SUMIFS(Libro!F:F,Libro!G:G,0)' }]);
  rec.addRow(['Saldo banco ajustado', { formula: 'B2+B3-B4' }]);
  rec.addRow(['Saldo según libros', dataset.key.bookClosingBalance]);
  rec.addRow(['Ajustes de libros (ver asientos)', { formula: 'B5-B6' }]);
  rec.getColumn(2).numFmt = MONEY;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Excel de trabajo de auditoría: transacciones con columnas de prueba por control (fórmulas). */
export async function auditDemoWorkbook(
  dataset: AuditDataset,
  poRequiredAbove: number,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Candidato demo';
  const creators = new Map(dataset.vendors.map((v) => [v.vendorId, v.createdBy]));
  sheetFromRows(
    wb,
    'Proveedores',
    ['ID', 'Nombre', 'Creado por'],
    dataset.vendors.map((v) => [v.vendorId, v.name, v.createdBy]),
    true,
  );
  const tx = sheetFromRows(
    wb,
    'Pruebas',
    [
      'ID',
      'Proveedor',
      'Factura',
      'Fecha',
      'Monto',
      'OC',
      'Recepcion',
      'Aprobada por',
      'Pago',
      'Creador proveedor',
      'Sin OC',
      'Pago antes',
      'Duplicada',
      'SoD',
    ],
    dataset.transactions.map((t) => [
      t.ref,
      t.vendorId,
      t.invoiceNumber,
      t.invoiceDate,
      toUnits(t.amount),
      t.poNumber,
      t.receiptDate,
      t.approvedBy,
      t.paymentDate,
      creators.get(t.vendorId) ?? null,
      null,
      null,
      null,
      null,
    ]),
  );
  dataset.transactions.forEach((_, i) => {
    const r = String(i + 2);
    tx.getCell(`K${r}`).value = {
      formula: `IF(AND(E${r}>${String(poRequiredAbove)},F${r}=""),"SIN OC","")`,
    };
    tx.getCell(`L${r}`).value = { formula: `IF(I${r}<G${r},"PAGO ANTES","")` };
    tx.getCell(`M${r}`).value = { formula: `IF(COUNTIFS(B:B,B${r},C:C,C${r})>1,"DUPLICADA","")` };
    tx.getCell(`N${r}`).value = { formula: `IF(J${r}=H${r},"SOD","")` };
  });
  const summary = wb.addWorksheet('Resumen');
  summary.addRow(['Prueba', 'Excepciones']).font = { bold: true };
  summary.addRow(['Sin OC', { formula: 'COUNTIF(Pruebas!K:K,"SIN OC")' }]);
  summary.addRow(['Pago antes de recepción', { formula: 'COUNTIF(Pruebas!L:L,"PAGO ANTES")' }]);
  summary.addRow(['Duplicadas', { formula: 'COUNTIF(Pruebas!M:M,"DUPLICADA")' }]);
  summary.addRow(['SoD', { formula: 'COUNTIF(Pruebas!N:N,"SOD")' }]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildDemoSolutions(): Promise<{
  accounting: DemoSolution<AccountingCaseAnswers>;
  audit: DemoSolution<AuditCaseAnswers>;
}> {
  const accountingCase = await loadSampleAccountingCase();
  const accountingData = generateAccountingDataset(accountingCase, FIXTURE_CASE_SEED, 'es');
  const names = new Map(accountingCase.chartOfAccounts.map((a) => [a.code, a.name]));
  const auditCase = await loadSampleAuditCase();
  const auditData = generateAuditDataset(auditCase, FIXTURE_CASE_SEED);
  return {
    accounting: {
      answers: accountingDemoAnswers(accountingData, names),
      workbook: await accountingDemoWorkbook(accountingData),
    },
    audit: {
      answers: auditDemoAnswers(auditData),
      workbook: await auditDemoWorkbook(auditData, auditCase.approvalPolicy.poRequiredAbove),
    },
  };
}
