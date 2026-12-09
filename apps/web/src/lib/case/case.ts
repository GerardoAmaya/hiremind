import {
  accountingCaseAnswersDraftSchema,
  accountingCaseAnswersSchema,
  accountingErrorTypeSchema,
  auditCaseAnswersDraftSchema,
  auditCaseAnswersSchema,
  auditDeviationTypeSchema,
  auditRiskSchema,
  auditSampleMethodSchema,
  CASE_EVIDENCE_MAX_BYTES,
  type AccountingCaseAnswers,
  type AccountingCaseAnswersDraft,
  type AccountingErrorType,
  type AuditCaseAnswers,
  type AuditCaseAnswersDraft,
  type AuditDeviationType,
  type CasePrefill,
} from '@hiremind/shared';
import { createBackupStore, issuesToErrors } from '@/lib/deliverable/backup';
import { localId, type DeliverableErrors } from '@/lib/deliverable/deliverable';

export const ACCOUNTING_ERROR_TYPES = accountingErrorTypeSchema.options;
export const AUDIT_DEVIATION_TYPES = auditDeviationTypeSchema.options;
export const AUDIT_SAMPLE_METHODS = auditSampleMethodSchema.options;
export const AUDIT_RISKS = auditRiskSchema.options;
export type AuditRisk = (typeof AUDIT_RISKS)[number];
export type AuditSampleMethod = (typeof AUDIT_SAMPLE_METHODS)[number];

export const CASE_LIMITS = {
  reconciliationItems: 40,
  adjustingEntries: 40,
  exceptions: 60,
  findings: 10,
  sampleRefs: 500,
} as const;

// ---------------------------------------------------------------------------------------------
// Montos
// ---------------------------------------------------------------------------------------------

/**
 * Lee un monto como lo escribiría alguien en Excel: "1,234.56", "1.234,56", "$ 300", "1 200".
 * Si hay coma y punto, el último es el decimal; una sola coma seguida de 1 o 2 dígitos al final es
 * decimal. Devuelve null si no es un número >= 0 (los negativos no tienen sentido en Debe/Haber).
 */
export function parseAmount(raw: string): number | null {
  let text = raw.trim().replace(/[\s $€£]/g, '');
  if (/^[A-Z]{3}/i.test(text)) text = text.slice(3);
  if (text === '') return null;
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    text = lastComma > lastDot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (lastComma !== -1) {
    text =
      /,\d{1,2}$/.test(text) && text.indexOf(',') === lastComma
        ? text.replace(',', '.')
        : text.replace(/,/g, '');
  }
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** Celda de monto -> número para el borrador (o se omite si está vacía o no se entiende). */
function amountOrUndefined(raw: string): number | undefined {
  const value = parseAmount(raw);
  return value === null ? undefined : Math.min(value, 1_000_000_000);
}

const cents = (n: number) => Math.round(n * 100);

/** Valor numérico de una celda (0 si está vacía o no se entiende) para los totales en vivo. */
export function cellAmount(raw: string): number {
  return parseAmount(raw) ?? 0;
}

const amountText = (n: number | undefined) => (n === undefined ? '' : String(n));

// ---------------------------------------------------------------------------------------------
// Pegado desde Excel: tipos por código o por etiqueta traducida
// ---------------------------------------------------------------------------------------------

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Busca un enum por su código o por su etiqueta (sin mayúsculas, acentos ni signos). */
export function matchOption<V extends string>(
  values: readonly V[],
  label: (value: V) => string,
  raw: string,
): V | '' {
  const wanted = fold(raw);
  if (!wanted) return '';
  return values.find((v) => fold(v) === wanted || fold(label(v)) === wanted) ?? '';
}

/** Referencias de línea del Excel: BK-0001 / LB-0001 / FAC-0001 (acepta minúsculas y "bk 1"). */
export function normalizeRef(raw: string, prefixes: readonly string[]): string | null {
  const match = /^([A-Za-z]{2,3})[-\s_]?(\d{1,4})$/.exec(raw.trim());
  if (!match) return null;
  const prefix = (match[1] as string).toUpperCase();
  if (!prefixes.includes(prefix)) return null;
  return `${prefix}-${(match[2] as string).padStart(4, '0')}`;
}

export const ACCOUNTING_REF_PREFIXES = ['BK', 'LB'] as const;
export const AUDIT_REF_PREFIXES = ['FAC'] as const;

/** En las celdas de referencia se normaliza al pegar; si no se reconoce, se deja tal cual. */
export function refCell(raw: string, prefixes: readonly string[]): string {
  return normalizeRef(raw, prefixes) ?? raw.trim().slice(0, 20);
}

// ---------------------------------------------------------------------------------------------
// Contabilidad
// ---------------------------------------------------------------------------------------------

/** Alias de tipo (no interface) para que encaje con GridRow, que tiene firma de índice. */
export type ReconRow = {
  readonly id: string;
  readonly transactionRef: string;
  readonly kind: string;
  readonly amount: string;
};

/** Alias de tipo (no interface) para que encaje con GridRow, que tiene firma de índice. */
export type EntryRow = {
  readonly id: string;
  readonly account: string;
  readonly debit: string;
  readonly credit: string;
  readonly memo: string;
};

export interface AccountingEditor {
  readonly reconciliationItems: readonly ReconRow[];
  readonly adjustingEntries: readonly EntryRow[];
  readonly note: string;
}

export const emptyReconRow = (): ReconRow => ({
  id: localId('rc'),
  transactionRef: '',
  kind: '',
  amount: '',
});

export const emptyEntryRow = (): EntryRow => ({
  id: localId('je'),
  account: '',
  debit: '',
  credit: '',
  memo: '',
});

export function accountingFromDraft(
  draft: AccountingCaseAnswersDraft | null | undefined,
): AccountingEditor {
  const items = (draft?.reconciliationItems ?? []).map<ReconRow>((item) => ({
    id: localId('rc'),
    transactionRef: item.transactionRef,
    kind: item.kind ?? '',
    amount: amountText(item.amount),
  }));
  const entries = (draft?.adjustingEntries ?? []).map<EntryRow>((line) => ({
    id: localId('je'),
    account: line.account,
    debit: line.debit ? String(line.debit) : '',
    credit: line.credit ? String(line.credit) : '',
    memo: line.memo ?? '',
  }));
  return {
    reconciliationItems: items.length > 0 ? items : [emptyReconRow()],
    adjustingEntries: entries.length > 0 ? entries : [emptyEntryRow(), emptyEntryRow()],
    note: draft?.note ?? '',
  };
}

const isBlankRecon = (row: ReconRow) =>
  row.transactionRef.trim() === '' && row.kind === '' && row.amount.trim() === '';
const isBlankEntry = (row: EntryRow) =>
  row.account.trim() === '' &&
  row.debit.trim() === '' &&
  row.credit.trim() === '' &&
  row.memo.trim() === '';

/** Estado -> PUT /draft. Las filas en blanco no viajan; los textos se recortan a los máximos. */
export function accountingToDraft(state: AccountingEditor): AccountingCaseAnswersDraft {
  const kinds = new Set<string>(ACCOUNTING_ERROR_TYPES);
  return {
    reconciliationItems: state.reconciliationItems
      .filter((row) => !isBlankRecon(row))
      .slice(0, CASE_LIMITS.reconciliationItems)
      .map((row) => {
        const amount = amountOrUndefined(row.amount);
        return {
          transactionRef: row.transactionRef.trim().slice(0, 20),
          ...(kinds.has(row.kind) ? { kind: row.kind as AccountingErrorType } : {}),
          ...(amount !== undefined ? { amount } : {}),
        };
      }),
    adjustingEntries: state.adjustingEntries
      .filter((row) => !isBlankEntry(row))
      .slice(0, CASE_LIMITS.adjustingEntries)
      .map((row) => {
        const debit = amountOrUndefined(row.debit);
        const credit = amountOrUndefined(row.credit);
        return {
          account: row.account.trim().slice(0, 120),
          ...(debit !== undefined ? { debit } : {}),
          ...(credit !== undefined ? { credit } : {}),
          memo: row.memo.trim().slice(0, 300),
        };
      }),
    note: state.note.slice(0, 6000),
  };
}

export interface EntryGroup {
  /** Número de asiento (1-based). */
  readonly n: number;
  /** Índices de las filas del asiento en la tabla. */
  readonly rows: readonly number[];
  readonly debit: number;
  readonly credit: number;
  readonly balanced: boolean;
}

/**
 * Agrupa las líneas en asientos: un asiento se cierra cuando su Debe iguala a su Haber (y no es
 * cero); la línea siguiente abre otro. Así el candidato escribe línea tras línea como en un libro
 * diario, sin un campo extra, y el agrupamiento sobrevive a recargar la página.
 */
export function groupEntries(rows: readonly EntryRow[]): EntryGroup[] {
  const groups: EntryGroup[] = [];
  let current: { rows: number[]; debit: number; credit: number } | null = null;
  rows.forEach((row, index) => {
    if (isBlankEntry(row)) return;
    current ??= { rows: [], debit: 0, credit: 0 };
    current.rows.push(index);
    current.debit += cellAmount(row.debit);
    current.credit += cellAmount(row.credit);
    if (current.debit > 0 && cents(current.debit) === cents(current.credit)) {
      groups.push({ n: groups.length + 1, ...current, balanced: true });
      current = null;
    }
  });
  if (current !== null) {
    const open: { rows: number[]; debit: number; credit: number } = current;
    groups.push({ n: groups.length + 1, ...open, balanced: false });
  }
  return groups;
}

export function entryTotals(rows: readonly EntryRow[]): { debit: number; credit: number } {
  return rows.reduce(
    (sum, row) => ({
      debit: sum.debit + cellAmount(row.debit),
      credit: sum.credit + cellAmount(row.credit),
    }),
    { debit: 0, credit: 0 },
  );
}

/** Índice en el borrador (sin filas en blanco) -> índice en la tabla. */
function visibleIndexes<T>(rows: readonly T[], blank: (row: T) => boolean): number[] {
  return rows.flatMap((row, index) => (blank(row) ? [] : [index]));
}

/**
 * Validación de entrega contra el contrato estricto, con errores por celda de la tabla (índices de
 * la tabla, no del borrador) y dos reglas propias: cada monto debe entenderse y el total del Debe
 * debe igualar al del Haber.
 */
export function validateAccounting(
  state: AccountingEditor,
): { ok: true; data: AccountingCaseAnswers } | { ok: false; errors: DeliverableErrors } {
  const draft = accountingToDraft(state);
  const recon = visibleIndexes(state.reconciliationItems, isBlankRecon);
  const entries = visibleIndexes(state.adjustingEntries, isBlankEntry);
  const errors: DeliverableErrors = {};

  // Montos escritos que no se entienden: el borrador los omite, así que se marcan aquí.
  recon.forEach((tableIndex) => {
    const row = state.reconciliationItems[tableIndex] as ReconRow;
    if (row.amount.trim() !== '' && parseAmount(row.amount) === null) {
      errors[`reconciliationItems.${tableIndex}.amount`] = { kind: 'number' };
    }
  });
  entries.forEach((tableIndex) => {
    const row = state.adjustingEntries[tableIndex] as EntryRow;
    for (const side of ['debit', 'credit'] as const) {
      if (row[side].trim() !== '' && parseAmount(row[side]) === null) {
        errors[`adjustingEntries.${tableIndex}.${side}`] = { kind: 'number' };
      }
    }
  });

  // En la entrega el contrato pide Debe y Haber numéricos: el lado vacío de cada línea vale 0.
  const result = accountingCaseAnswersSchema.safeParse({
    ...draft,
    adjustingEntries: draft.adjustingEntries?.map((line) => ({
      account: line.account,
      debit: line.debit ?? 0,
      credit: line.credit ?? 0,
      memo: line.memo,
    })),
  });
  if (!result.success) {
    const mapped = issuesToErrors(result.error.issues, (path) => {
      const [head, index, field] = path;
      if ((head === 'reconciliationItems' || head === 'adjustingEntries') && index !== undefined) {
        const table = head === 'reconciliationItems' ? recon : entries;
        const tableIndex = table[Number(index)] ?? Number(index);
        // El refine "solo Debe o solo Haber" no trae campo: se marca en la fila.
        return field === undefined
          ? `${head}.${tableIndex}`
          : `${head}.${tableIndex}.${String(field)}`;
      }
      return String(head ?? '');
    });
    for (const [key, issue] of Object.entries(mapped)) {
      if (errors[key]) continue;
      // Una fila de asiento sin campo es el refine de un solo lado.
      errors[key] = /^adjustingEntries\.\d+$/.test(key) ? { kind: 'oneSide' } : issue;
    }
  }

  const totals = entryTotals(state.adjustingEntries);
  if (entries.length > 0 && cents(totals.debit) !== cents(totals.credit)) {
    errors.adjustingEntries ??= { kind: 'unbalanced' };
  }

  if (Object.keys(errors).length > 0 || !result.success) {
    return { ok: false, errors };
  }
  return { ok: true, data: result.data };
}

export const accountingBackup = createBackupStore(
  'case-accounting',
  accountingCaseAnswersDraftSchema,
);

// ---------------------------------------------------------------------------------------------
// Auditoría
// ---------------------------------------------------------------------------------------------

/** Alias de tipo (no interface) para que encaje con GridRow, que tiene firma de índice. */
export type ExceptionRow = {
  readonly id: string;
  readonly transactionRef: string;
  readonly deviationType: string;
};

export interface FindingCard {
  readonly id: string;
  readonly condition: string;
  readonly criteria: string;
  readonly cause: string;
  readonly effect: string;
  readonly recommendation: string;
  readonly risk: AuditRisk | '';
}

export const FINDING_FIELDS = [
  'condition',
  'criteria',
  'cause',
  'effect',
  'recommendation',
] as const;

export interface AuditEditor {
  readonly sample: {
    readonly method: AuditSampleMethod | '';
    readonly size: string;
    readonly justification: string;
    readonly transactionRefs: readonly string[];
  };
  readonly exceptions: readonly ExceptionRow[];
  readonly findings: readonly FindingCard[];
}

export const emptyExceptionRow = (): ExceptionRow => ({
  id: localId('ex'),
  transactionRef: '',
  deviationType: '',
});

export const emptyFinding = (): FindingCard => ({
  id: localId('fd'),
  condition: '',
  criteria: '',
  cause: '',
  effect: '',
  recommendation: '',
  risk: '',
});

export function auditFromDraft(draft: AuditCaseAnswersDraft | null | undefined): AuditEditor {
  const exceptions = (draft?.exceptions ?? []).map<ExceptionRow>((row) => ({
    id: localId('ex'),
    transactionRef: row.transactionRef,
    deviationType: row.deviationType ?? '',
  }));
  const findings = (draft?.findings ?? []).map<FindingCard>((f) => ({
    id: localId('fd'),
    condition: f.condition ?? '',
    criteria: f.criteria ?? '',
    cause: f.cause ?? '',
    effect: f.effect ?? '',
    recommendation: f.recommendation ?? '',
    risk: f.risk ?? '',
  }));
  return {
    sample: {
      method: draft?.sample?.method ?? '',
      size: draft?.sample?.size ? String(draft.sample.size) : '',
      justification: draft?.sample?.justification ?? '',
      transactionRefs: draft?.sample?.transactionRefs ?? [],
    },
    exceptions: exceptions.length > 0 ? exceptions : [emptyExceptionRow()],
    findings: findings.length > 0 ? findings : [emptyFinding()],
  };
}

const isBlankException = (row: ExceptionRow) =>
  row.transactionRef.trim() === '' && row.deviationType === '';
const isBlankFinding = (f: FindingCard) =>
  FINDING_FIELDS.every((field) => f[field].trim() === '') && f.risk === '';

/** El tamaño se escribe como texto: solo enteros 0..500 llegan al borrador. */
function sampleSize(raw: string): number | undefined {
  if (!/^\d{1,3}$/.test(raw.trim())) return undefined;
  const n = Number(raw.trim());
  return n <= 500 ? n : undefined;
}

export function auditToDraft(state: AuditEditor): AuditCaseAnswersDraft {
  const types = new Set<string>(AUDIT_DEVIATION_TYPES);
  const size = sampleSize(state.sample.size);
  return {
    sample: {
      ...(state.sample.method ? { method: state.sample.method } : {}),
      ...(size !== undefined ? { size } : {}),
      justification: state.sample.justification.slice(0, 2000),
      transactionRefs: state.sample.transactionRefs.slice(0, CASE_LIMITS.sampleRefs),
    },
    exceptions: state.exceptions
      .filter((row) => !isBlankException(row))
      .slice(0, CASE_LIMITS.exceptions)
      .map((row) => ({
        transactionRef: row.transactionRef.trim().slice(0, 20),
        ...(types.has(row.deviationType)
          ? { deviationType: row.deviationType as AuditDeviationType }
          : {}),
      })),
    findings: state.findings
      .filter((f) => !isBlankFinding(f))
      .slice(0, CASE_LIMITS.findings)
      .map((f) => ({
        condition: f.condition.slice(0, 1500),
        criteria: f.criteria.slice(0, 1500),
        cause: f.cause.slice(0, 1500),
        effect: f.effect.slice(0, 1500),
        recommendation: f.recommendation.slice(0, 1500),
        ...(f.risk ? { risk: f.risk } : {}),
      })),
  };
}

export function validateAudit(
  state: AuditEditor,
): { ok: true; data: AuditCaseAnswers } | { ok: false; errors: DeliverableErrors } {
  const draft = auditToDraft(state);
  const exceptions = visibleIndexes(state.exceptions, isBlankException);
  const findings = visibleIndexes(state.findings, isBlankFinding);
  const errors: DeliverableErrors = {};
  if (state.sample.size.trim() !== '' && sampleSize(state.sample.size) === undefined) {
    errors['sample.size'] = { kind: 'number' };
  }
  const result = auditCaseAnswersSchema.safeParse(draft);
  if (!result.success) {
    const mapped = issuesToErrors(result.error.issues, (path) => {
      const [head, a, b] = path;
      if (head === 'sample') {
        if (a === 'transactionRefs') return 'sample.transactionRefs';
        return a === undefined ? 'sample.transactionRefs' : `sample.${String(a)}`;
      }
      if (head === 'exceptions' && a !== undefined) {
        const tableIndex = exceptions[Number(a)] ?? Number(a);
        return b === undefined
          ? `exceptions.${tableIndex}`
          : `exceptions.${tableIndex}.${String(b)}`;
      }
      if (head === 'findings' && a !== undefined) {
        const cardIndex = findings[Number(a)] ?? Number(a);
        return b === undefined ? `findings.${cardIndex}` : `findings.${cardIndex}.${String(b)}`;
      }
      return String(head ?? '');
    });
    for (const [key, issue] of Object.entries(mapped)) {
      if (errors[key]) continue;
      // El refine de la muestra (sin campo concreto) es de referencias repetidas.
      errors[key] =
        key === 'sample.transactionRefs' && issue.kind === 'invalid'
          ? { kind: 'duplicate' }
          : issue;
    }
  }
  if (Object.keys(errors).length > 0 || !result.success) return { ok: false, errors };
  return { ok: true, data: result.data };
}

export const auditBackup = createBackupStore('case-audit', auditCaseAnswersDraftSchema);

// ---------------------------------------------------------------------------------------------
// Evidencia (Excel de trabajo)
// ---------------------------------------------------------------------------------------------

export const EVIDENCE_ACCEPT =
  '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type EvidenceCheck = { ok: true } | { ok: false; reason: 'type' | 'size' | 'empty' };

/**
 * Chequeo en el cliente antes de subir: solo .xlsx (extensión; el tipo MIME varía por navegador y
 * el servidor valida el contenido de verdad) y como mucho CASE_EVIDENCE_MAX_BYTES.
 */
export function checkEvidence(file: Pick<File, 'name' | 'size' | 'type'>): EvidenceCheck {
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, reason: 'type' };
  if (file.size === 0) return { ok: false, reason: 'empty' };
  if (file.size > CASE_EVIDENCE_MAX_BYTES) return { ok: false, reason: 'size' };
  return { ok: true };
}

// ---------- Prellenado desde el Excel ----------

/**
 * Aplica al formulario lo leído de las hojas de respuestas del Excel. Solo reemplaza las tablas
 * (partidas y asientos); la nota redactada se conserva. null si el libro no traía contabilidad.
 */
export function accountingWithPrefill(
  state: AccountingEditor,
  prefill: CasePrefill,
): AccountingEditor | null {
  if (prefill.accounting === undefined) return null;
  return accountingFromDraft({ ...accountingToDraft(state), ...prefill.accounting });
}

/**
 * Igual para auditoría: reemplaza las transacciones de la muestra (y su tamaño si faltaba) y las
 * excepciones; el método, la justificación y los hallazgos se conservan.
 */
export function auditWithPrefill(state: AuditEditor, prefill: CasePrefill): AuditEditor | null {
  if (prefill.audit === undefined) return null;
  const draft = auditToDraft(state);
  const refs = prefill.audit.sample?.transactionRefs ?? [];
  return auditFromDraft({
    ...draft,
    exceptions: prefill.audit.exceptions ?? draft.exceptions,
    sample:
      refs.length > 0
        ? {
            ...draft.sample,
            transactionRefs: refs,
            // El tamaño declarado manda; si aún no lo puso, es el de la lista.
            size: draft.sample?.size ?? Math.min(refs.length, CASE_LIMITS.sampleRefs),
          }
        : draft.sample,
  });
}

/** Cuántas filas trae el prellenado (para avisarle al candidato antes de aplicarlo). */
export function prefillCounts(prefill: CasePrefill): { first: number; second: number } {
  if (prefill.accounting !== undefined) {
    return {
      first: prefill.accounting.reconciliationItems?.length ?? 0,
      second: prefill.accounting.adjustingEntries?.length ?? 0,
    };
  }
  return {
    first: prefill.audit?.sample?.transactionRefs?.length ?? 0,
    second: prefill.audit?.exceptions?.length ?? 0,
  };
}
