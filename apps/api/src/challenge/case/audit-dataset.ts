import type {
  AuditAnswerKey,
  AuditDeviationType,
  GeneratedAuditCase,
  Language,
} from '@hiremind/shared';
import { detectLanguage } from '../product-case.js';
import { addDays, daysBetween, pad4, Prng, toCents, toUnits } from './prng.js';

/**
 * Dataset de auditoría P2P (F4.5b): libro de facturas y pagos con órdenes de compra, recepciones,
 * aprobaciones y usuarios, generado en código desde el escenario de la IA y una semilla. Las
 * desviaciones sembradas se inyectan en filas propias y la clave se deriva de esa inyección. Las
 * filas normales cumplen TODAS las reglas de control (por construcción y comprobado después).
 */

export interface AuditTransaction {
  ref: string;
  vendorId: string;
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  /** Centavos. */
  amount: number;
  poNumber: string | null;
  poDate: string | null;
  receiptId: string;
  receiptDate: string;
  enteredBy: string;
  approvedBy: string;
  approvalDate: string;
  paymentId: string;
  paymentDate: string;
  releasedBy: string;
}

export interface AuditVendor {
  vendorId: string;
  name: string;
  category: string;
  paymentTermsDays: number;
  createdBy: string;
  createdAt: string;
}

export interface AuditDataset {
  seed: number;
  transactions: AuditTransaction[];
  vendors: AuditVendor[];
  key: AuditAnswerKey;
}

const NORMAL_MIN = 360;
const NORMAL_MAX = 430;

interface Approver {
  userId: string;
  limit: number;
}

function approversOf(scenario: GeneratedAuditCase): Approver[] {
  return scenario.users
    .filter((u) => (u.role === 'APPROVER' || u.role === 'CONTROLLER') && u.approvalLimit > 0)
    .map((u) => ({ userId: u.userId, limit: toCents(u.approvalLimit) }))
    .sort((a, b) => a.limit - b.limit || (a.userId < b.userId ? -1 : 1));
}

const userIdsWithRole = (scenario: GeneratedAuditCase, role: string) =>
  scenario.users.filter((u) => u.role === role).map((u) => u.userId);

/** Verificaciones del escenario después de Zod (lo que el generador necesita). */
export function validateAuditScenario(
  scenario: GeneratedAuditCase,
  language: Language | null,
): string[] {
  const errors: string[] = [];
  const span = daysBetween(scenario.periodStart, scenario.periodEnd);
  if (span < 27 || span > 184) errors.push('the period must last between 1 and 6 months');

  const controls = new Set<string>();
  scenario.rcm.forEach((row, i) => {
    if (row.controlId !== `C-${String(i + 1)}`)
      errors.push(`RCM row ${String(i + 1)} must be C-${String(i + 1)}`);
    controls.add(row.controlId);
  });
  const userIds = new Set<string>();
  for (const u of scenario.users) {
    if (userIds.has(u.userId)) errors.push(`user ${u.userId} is repeated`);
    userIds.add(u.userId);
    const approves = u.role === 'APPROVER' || u.role === 'CONTROLLER';
    if (!approves && u.approvalLimit > 0)
      errors.push(`${u.userId} does not approve: approvalLimit must be 0`);
  }
  for (const role of ['MASTER_DATA', 'AP_CLERK', 'TREASURY'] as const) {
    if (userIdsWithRole(scenario, role).length === 0)
      errors.push(`at least one user must have role ${role}`);
  }
  const approvers = approversOf(scenario);
  const limits = new Set(approvers.map((a) => a.limit));
  if (approvers.length < 2 || limits.size < 2) {
    errors.push('at least two approvers with different approval limits are required');
  }
  const lowest = approvers[0]?.limit ?? 0;
  const po = toCents(scenario.approvalPolicy.poRequiredAbove);
  if (lowest > 0 && po >= lowest) {
    errors.push('poRequiredAbove must be lower than the lowest approval limit');
  }
  if (lowest > 0 && lowest < 50_000) errors.push('the lowest approval limit must be at least 500');
  const highest = approvers.at(-1)?.limit ?? 0;
  if (highest > 0 && highest < po * 3) {
    errors.push('the highest approval limit must be at least three times poRequiredAbove');
  }
  const vendorIds = new Set<string>();
  scenario.vendors.forEach((v, i) => {
    const expected = `V-${String(i + 1).padStart(3, '0')}`;
    if (v.vendorId !== expected) errors.push(`vendor ${String(i + 1)} must have id ${expected}`);
    vendorIds.add(v.vendorId);
  });

  const weights = scenario.rubric.reduce((sum, r) => sum + r.weight, 0);
  if (weights !== 100) errors.push(`rubric weights must add up to 100 (got ${String(weights)})`);
  scenario.rubric.forEach((r, i) => {
    if (r.key !== `R-${String(i + 1)}`)
      errors.push(`rubric criterion ${String(i + 1)} must be R-${String(i + 1)}`);
  });

  const types = new Set<AuditDeviationType>();
  let sod = 0;
  scenario.seededDeviations.forEach((d, i) => {
    if (d.key !== `D-${String(i + 1)}`)
      errors.push(`seeded deviation ${String(i + 1)} must have key D-${String(i + 1)}`);
    if (!controls.has(d.controlId))
      errors.push(`${d.key}: control ${d.controlId} is not in the RCM`);
    types.add(d.type);
    if (d.type === 'SOD_VENDOR_APPROVAL') sod += 1;
  });
  if (types.size < 4) errors.push('use at least 4 different seeded deviation types');
  if (sod > 0 && scenario.vendors.length < sod + 4)
    errors.push('not enough vendors for the segregation of duties deviations');

  if (language !== null) {
    const expectedName = language === 'es' ? 'Spanish' : 'English';
    for (const [label, text] of [
      ['business context', scenario.businessContext],
      ['process narrative', scenario.processNarrative],
      ['task', scenario.task],
    ] as const) {
      const detected = detectLanguage(text);
      if (detected !== null && detected !== language)
        errors.push(`the ${label} must be written in ${expectedName}`);
    }
  }
  return errors;
}

interface Draft extends Omit<AuditTransaction, 'ref' | 'vendorName'> {
  order: number;
  deviationKey?: string;
}

/**
 * Genera el dataset (determinista). Supone un escenario que ya pasó `validateAuditScenario`.
 */
export function generateAuditDataset(scenario: GeneratedAuditCase, seed: number): AuditDataset {
  const rng = new Prng(seed);
  const approvers = approversOf(scenario);
  const lowest = approvers[0] ?? { userId: 'U-00', limit: 0 };
  const highest = approvers.at(-1) ?? lowest;
  const clerks = userIdsWithRole(scenario, 'AP_CLERK');
  const treasury = userIdsWithRole(scenario, 'TREASURY');
  const masterData = userIdsWithRole(scenario, 'MASTER_DATA');
  const poLimit = toCents(scenario.approvalPolicy.poRequiredAbove);
  const span = daysBetween(scenario.periodStart, scenario.periodEnd);
  /** Facturas hasta 12 días antes del cierre: aprobación y pago caben en el periodo. */
  const lastInvoiceDay = Math.max(1, span - 12);

  // Proveedores reservados para SoD: los crea un aprobador (el resto, maestro de datos).
  const sodDeviations = scenario.seededDeviations.filter((d) => d.type === 'SOD_VENDOR_APPROVAL');
  const sodVendors = new Map<string, string>();
  sodDeviations.forEach((d, i) => {
    const vendor = scenario.vendors[scenario.vendors.length - 1 - i];
    const approver = approvers[i % Math.max(1, approvers.length - 1)] ?? lowest;
    if (vendor !== undefined) sodVendors.set(d.key, `${vendor.vendorId}|${approver.userId}`);
  });
  const sodCreator = new Map<string, string>();
  for (const v of sodVendors.values()) {
    const [vendorId, userId] = v.split('|') as [string, string];
    sodCreator.set(vendorId, userId);
  }
  const vendors: AuditVendor[] = scenario.vendors.map((v) => ({
    vendorId: v.vendorId,
    name: v.name,
    category: v.category,
    paymentTermsDays: v.paymentTermsDays,
    createdBy: sodCreator.get(v.vendorId) ?? rng.pick(masterData),
    createdAt: addDays(scenario.periodStart, -rng.int(30, 900)),
  }));
  const vendorName = new Map(vendors.map((v) => [v.vendorId, v.name]));

  const usedVendorDate = new Set<string>();
  const invoiceSeq = new Map<string, number>();
  let poSeq = rng.int(4_000, 7_000);
  let receiptSeq = rng.int(2_000, 5_000);
  let paymentSeq = rng.int(9_000, 15_000);
  const nextInvoiceNumber = (vendorId: string) => {
    const n = (invoiceSeq.get(vendorId) ?? rng.int(100, 900)) + rng.int(1, 40);
    invoiceSeq.set(vendorId, n);
    return `${vendorId.slice(2)}-${String(n).padStart(5, '0')}`;
  };
  const reserveDate = (vendorId: string, preferred: number): string => {
    for (let k = 0; k < span + 1; k += 1) {
      const day = (preferred + k) % (lastInvoiceDay + 1);
      const date = addDays(scenario.periodStart, day);
      if (!usedVendorDate.has(`${vendorId}|${date}`)) {
        usedVendorDate.add(`${vendorId}|${date}`);
        return date;
      }
    }
    throw new Error('no free invoice date for the vendor');
  };
  /** Aprobador elegible de menor límite (sin el creador del proveedor, por SoD). */
  const approverFor = (amount: number, vendorId: string) => {
    const blocked = sodCreator.get(vendorId);
    return (approvers.find((a) => a.limit >= amount && a.userId !== blocked) ?? highest).userId;
  };

  let order = 0;
  const drafts: Draft[] = [];
  /** Fila limpia (cumple todos los controles) con los campos que se pidan sobrescritos. */
  const clean = (p: {
    vendorId: string;
    amount: number;
    invoiceDate: string;
    withPo?: boolean;
    approvedBy?: string;
    invoiceNumber?: string;
  }): Draft => {
    const withPo = p.withPo ?? (p.amount > poLimit || rng.chance(0.6));
    const poDate = withPo ? addDays(p.invoiceDate, -rng.int(5, 25)) : null;
    const receiptDate = addDays(p.invoiceDate, -rng.int(0, 4));
    const approvalDate = addDays(p.invoiceDate, rng.int(0, 3));
    const paymentDate = addDays(approvalDate, rng.int(1, 8));
    order += 1;
    return {
      vendorId: p.vendorId,
      invoiceNumber: p.invoiceNumber ?? nextInvoiceNumber(p.vendorId),
      invoiceDate: p.invoiceDate,
      amount: p.amount,
      poNumber: withPo ? `OC-${String((poSeq += rng.int(1, 6)))}` : null,
      poDate,
      receiptId: `REC-${String((receiptSeq += rng.int(1, 5)))}`,
      receiptDate,
      enteredBy: rng.pick(clerks),
      approvedBy: p.approvedBy ?? approverFor(p.amount, p.vendorId),
      approvalDate,
      paymentId: `PAG-${String((paymentSeq += rng.int(1, 4)))}`,
      paymentDate,
      releasedBy: rng.pick(treasury),
      order,
    };
  };

  const normalVendors = scenario.vendors.map((v) => v.vendorId);
  const total = rng.int(NORMAL_MIN, NORMAL_MAX);
  // Tope de las filas normales: bajo el límite más alto (nunca violan la política).
  const maxNormal = Math.floor(highest.limit * 0.9) / 100;
  for (let i = 0; i < total; i += 1) {
    const vendorId = rng.pick(normalVendors);
    const amount = rng.cents(80, Math.max(200, Math.min(maxNormal, 60_000)));
    drafts.push(
      clean({ vendorId, amount, invoiceDate: reserveDate(vendorId, rng.int(0, lastInvoiceDay)) }),
    );
  }

  // Desviaciones sembradas: filas nuevas que rompen exactamente un control.
  const deviationVendors = normalVendors.filter((v) => !sodCreator.has(v));
  const key: AuditAnswerKey['deviations'] = [];
  const mark = (
    rows: Draft[],
    deviation: (typeof scenario.seededDeviations)[number],
    primary: Draft,
  ) => {
    for (const r of rows) r.deviationKey = deviation.key;
    drafts.push(...rows);
    key.push({
      deviationKey: deviation.key,
      type: deviation.type,
      controlId: deviation.controlId,
      transactionRef: `#${String(primary.order)}`,
      acceptedRefs: rows.map((r) => `#${String(r.order)}`),
      amount: toUnits(
        deviation.type === 'SPLIT_INVOICE'
          ? rows.reduce((s, r) => s + r.amount, 0)
          : primary.amount,
      ),
    });
  };
  for (const deviation of scenario.seededDeviations) {
    const vendorId = rng.pick(deviationVendors);
    const date = () => reserveDate(vendorId, rng.int(0, lastInvoiceDay));
    switch (deviation.type) {
      case 'INVOICE_WITHOUT_PO': {
        const amount = Math.min(
          poLimit * rng.int(2, 4) + rng.int(100, 9_999),
          Math.floor(highest.limit * 0.9),
        );
        const row = clean({ vendorId, amount, invoiceDate: date(), withPo: false });
        mark([row], deviation, row);
        break;
      }
      case 'DUPLICATE_PAYMENT': {
        const amount = rng.cents(Math.max(poLimit / 100, 500), Math.min(maxNormal, 30_000));
        const first = clean({ vendorId, amount, invoiceDate: date() });
        const second = clean({
          vendorId,
          amount,
          invoiceDate: reserveDate(
            vendorId,
            daysBetween(scenario.periodStart, first.invoiceDate) + rng.int(3, 9),
          ),
          invoiceNumber: first.invoiceNumber,
        });
        mark([first, second], deviation, second);
        break;
      }
      case 'APPROVAL_ABOVE_LIMIT': {
        const above = approvers.find((a) => a.limit > lowest.limit) ?? highest;
        const amount = rng.int(
          lowest.limit + 10_000,
          Math.max(lowest.limit + 10_001, Math.min(above.limit, lowest.limit * 3)),
        );
        const row = clean({
          vendorId,
          amount,
          invoiceDate: date(),
          withPo: true,
          approvedBy: lowest.userId,
        });
        mark([row], deviation, row);
        break;
      }
      case 'SOD_VENDOR_APPROVAL': {
        const [sodVendor, userId] = (sodVendors.get(deviation.key) ?? '').split('|') as [
          string,
          string,
        ];
        const limit = approvers.find((a) => a.userId === userId)?.limit ?? lowest.limit;
        const amount = rng.int(Math.min(poLimit + 5_000, limit - 1), limit - 1);
        const row = clean({
          vendorId: sodVendor,
          amount,
          invoiceDate: reserveDate(sodVendor, rng.int(0, lastInvoiceDay)),
          withPo: true,
          approvedBy: userId,
        });
        mark([row], deviation, row);
        break;
      }
      case 'PAYMENT_BEFORE_RECEIPT': {
        const amount = rng.cents(Math.max(poLimit / 100, 400), Math.min(maxNormal, 25_000));
        const row = clean({ vendorId, amount, invoiceDate: date(), withPo: true });
        row.receiptDate = addDays(row.paymentDate, rng.int(2, 10));
        mark([row], deviation, row);
        break;
      }
      case 'SPLIT_INVOICE': {
        const approver = lowest;
        const parts = rng.int(2, 3);
        const invoiceDate = date();
        const rows: Draft[] = [];
        for (let p = 0; p < parts; p += 1) {
          const amount = rng.int(Math.floor(approver.limit * 0.72), approver.limit - 100);
          rows.push(
            clean({
              vendorId,
              amount,
              invoiceDate,
              withPo: amount > poLimit,
              approvedBy: approver.userId,
            }),
          );
        }
        const first = rows[0];
        if (first !== undefined) mark(rows, deviation, first);
        break;
      }
    }
  }

  // Orden por fecha de factura (estable) y referencias FAC consecutivas.
  drafts.sort((a, b) =>
    a.invoiceDate === b.invoiceDate ? a.order - b.order : a.invoiceDate < b.invoiceDate ? -1 : 1,
  );
  const refByOrder = new Map<string, string>();
  const transactions: AuditTransaction[] = drafts.map((d, i) => {
    const ref = `FAC-${pad4(i + 1)}`;
    refByOrder.set(`#${String(d.order)}`, ref);
    return {
      ref,
      vendorId: d.vendorId,
      vendorName: vendorName.get(d.vendorId) ?? d.vendorId,
      invoiceNumber: d.invoiceNumber,
      invoiceDate: d.invoiceDate,
      amount: d.amount,
      poNumber: d.poNumber,
      poDate: d.poDate,
      receiptId: d.receiptId,
      receiptDate: d.receiptDate,
      enteredBy: d.enteredBy,
      approvedBy: d.approvedBy,
      approvalDate: d.approvalDate,
      paymentId: d.paymentId,
      paymentDate: d.paymentDate,
      releasedBy: d.releasedBy,
    };
  });
  const resolve = (ref: string) => refByOrder.get(ref) ?? ref;
  return {
    seed,
    transactions,
    vendors,
    key: {
      kind: 'AUDIT',
      seed,
      currency: scenario.currency,
      transactionCount: transactions.length,
      deviations: key.map((d) => ({
        ...d,
        transactionRef: resolve(d.transactionRef),
        acceptedRefs: d.acceptedRefs.map(resolve).sort(),
      })),
    },
  };
}

/** Desviación encontrada por el auditor de referencia. */
export interface DetectedDeviation {
  type: AuditDeviationType;
  refs: string[];
}

/**
 * Auditor de referencia: aplica cada control a los datos, como lo haría un auditor con filtros y
 * tablas dinámicas. Comprueba que cada desviación sembrada es detectable (y solo esas).
 */
export function auditTransactions(
  scenario: GeneratedAuditCase,
  dataset: Pick<AuditDataset, 'transactions' | 'vendors'>,
): DetectedDeviation[] {
  const limits = new Map(scenario.users.map((u) => [u.userId, toCents(u.approvalLimit)]));
  const creator = new Map(dataset.vendors.map((v) => [v.vendorId, v.createdBy]));
  const poLimit = toCents(scenario.approvalPolicy.poRequiredAbove);
  const out: DetectedDeviation[] = [];
  const groups = (keyOf: (t: AuditTransaction) => string) => {
    const map = new Map<string, AuditTransaction[]>();
    for (const t of dataset.transactions) map.set(keyOf(t), [...(map.get(keyOf(t)) ?? []), t]);
    return [...map.values()].filter((g) => g.length > 1);
  };
  for (const t of dataset.transactions) {
    if (t.amount > poLimit && t.poNumber === null)
      out.push({ type: 'INVOICE_WITHOUT_PO', refs: [t.ref] });
    if ((limits.get(t.approvedBy) ?? 0) < t.amount)
      out.push({ type: 'APPROVAL_ABOVE_LIMIT', refs: [t.ref] });
    if (creator.get(t.vendorId) === t.approvedBy)
      out.push({ type: 'SOD_VENDOR_APPROVAL', refs: [t.ref] });
    if (t.paymentDate < t.receiptDate) out.push({ type: 'PAYMENT_BEFORE_RECEIPT', refs: [t.ref] });
  }
  for (const g of groups((t) => `${t.vendorId}|${t.invoiceNumber}`)) {
    out.push({ type: 'DUPLICATE_PAYMENT', refs: g.map((t) => t.ref).sort() });
  }
  for (const g of groups((t) => `${t.vendorId}|${t.invoiceDate}|${t.approvedBy}`)) {
    const limit = limits.get(g[0]?.approvedBy ?? '') ?? 0;
    const sum = g.reduce((s, t) => s + t.amount, 0);
    if (g.every((t) => t.amount <= limit) && sum > limit) {
      out.push({ type: 'SPLIT_INVOICE', refs: g.map((t) => t.ref).sort() });
    }
  }
  return out;
}

/**
 * Verificación de coherencia (sin runner): cada desviación sembrada aparece una sola vez y la
 * detecta el auditor de referencia; las filas normales no disparan ningún control; la clave
 * coincide con los datos.
 */
export function checkAuditDataset(scenario: GeneratedAuditCase, dataset: AuditDataset): string[] {
  const errors: string[] = [];
  const detected = auditTransactions(scenario, dataset);
  if (dataset.key.deviations.length !== scenario.seededDeviations.length) {
    errors.push('the key does not have one item per seeded deviation');
  }
  const sameRefs = (a: string[], b: string[]) =>
    a.length === b.length && a.every((r, i) => r === b[i]);
  const used = new Set<number>();
  for (const d of dataset.key.deviations) {
    const matches = detected
      .map((x, i) => ({ x, i }))
      .filter(({ x }) => x.type === d.type && sameRefs(x.refs, d.acceptedRefs));
    if (matches.length !== 1) {
      errors.push(`${d.deviationKey} (${d.type}) is not detectable exactly once in the data`);
      continue;
    }
    used.add(matches[0]?.i ?? -1);
    if (!d.acceptedRefs.includes(d.transactionRef))
      errors.push(`${d.deviationKey}: the key reference is wrong`);
  }
  if (used.size !== detected.length) {
    errors.push(
      `the data has ${String(detected.length - used.size)} unexpected control exceptions`,
    );
  }
  const refs = new Set(dataset.transactions.map((t) => t.ref));
  if (refs.size !== dataset.transactions.length)
    errors.push('transaction references are not unique');
  if (dataset.key.transactionCount !== dataset.transactions.length)
    errors.push('the key transaction count is wrong');
  for (const t of dataset.transactions) {
    if (t.invoiceDate > scenario.periodEnd || t.invoiceDate < scenario.periodStart) {
      errors.push(`${t.ref}: invoice date outside the period`);
      break;
    }
  }
  if (dataset.transactions.length < 300 || dataset.transactions.length > 500) {
    errors.push('the dataset size is out of range');
  }
  return errors;
}
