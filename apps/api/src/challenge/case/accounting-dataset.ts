import type {
  AccountingAnswerKey,
  AccountingErrorType,
  GeneratedAccountingCase,
  Language,
  SeededAccountingError,
} from '@hiremind/shared';
import { detectLanguage } from '../product-case.js';
import { addDays, pad4, Prng, toCents, toUnits } from './prng.js';

/**
 * Dataset de contabilidad (F4.5b): extracto bancario + libro de bancos de un mes, generados en
 * código a partir del escenario de la IA y una semilla. Los errores sembrados se inyectan con
 * parámetros exactos y la clave se deriva de esa inyección (coherente por construcción). Montos
 * internos en centavos enteros: nunca hay errores de punto flotante en los totales.
 */

export interface BankLine {
  ref: string;
  date: string;
  document: string;
  description: string;
  /** Retiro (cargo) en centavos. */
  debit: number;
  /** Depósito (abono) en centavos. */
  credit: number;
  balance: number;
}

export interface BookLine {
  ref: string;
  date: string;
  document: string;
  concept: string;
  counterparty: string;
  /** Cuenta contrapartida del asiento. */
  account: string;
  /** Aumento de caja (Debe) en centavos. */
  debit: number;
  /** Disminución de caja (Haber) en centavos. */
  credit: number;
  balance: number;
}

export interface AccountingDataset {
  seed: number;
  openingBalance: number;
  bank: BankLine[];
  book: BookLine[];
  key: AccountingAnswerKey;
}

/** Roles de cuenta que el generador necesita (exactamente una cuenta cada uno). */
const REQUIRED_ROLES = [
  'CASH',
  'BANK_FEES',
  'INTEREST_INCOME',
  'ACCOUNTS_RECEIVABLE',
  'ACCOUNTS_PAYABLE',
] as const;
type RequiredRole = (typeof REQUIRED_ROLES)[number];

/** Rango de pares normales (banco y libro coinciden): ~120 pares = ~250 líneas en total. */
const NORMAL_PAIRS_MIN = 112;
const NORMAL_PAIRS_MAX = 128;

const TEXT = {
  es: {
    receipt: 'Cobro a cliente',
    checkDeposit: 'Depósito de cheque de cliente',
    supplierCheck: 'Pago a proveedor con cheque',
    supplierTransfer: 'Pago a proveedor por transferencia',
    payroll: 'Pago de planilla',
    rent: 'Pago de alquiler de bodega',
    utilities: 'Pago de servicios (energía y agua)',
    taxes: 'Pago de impuestos del mes anterior',
    bankDeposit: 'Depósito',
    bankTransferIn: 'Transferencia recibida',
    bankCheck: 'Cheque pagado',
    bankTransferOut: 'Transferencia enviada',
    bankFee: 'Comisión por manejo de cuenta',
    interest: 'Intereses ganados',
    internal: 'Interno',
    bankName: 'Banco',
  },
  en: {
    receipt: 'Customer receipt',
    checkDeposit: 'Customer check deposit',
    supplierCheck: 'Supplier payment by check',
    supplierTransfer: 'Supplier payment by transfer',
    payroll: 'Payroll payment',
    rent: 'Warehouse rent payment',
    utilities: 'Utilities payment (power and water)',
    taxes: 'Prior month tax payment',
    bankDeposit: 'Deposit',
    bankTransferIn: 'Incoming transfer',
    bankCheck: 'Check paid',
    bankTransferOut: 'Outgoing transfer',
    bankFee: 'Account service charge',
    interest: 'Interest earned',
    internal: 'Internal',
    bankName: 'Bank',
  },
} as const;

function daysInMonth(periodMonth: string): number {
  const [y, m] = periodMonth.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function dateOf(periodMonth: string, day: number): string {
  return `${periodMonth}-${String(day).padStart(2, '0')}`;
}

function dayOf(date: string): number {
  return Number(date.slice(8, 10));
}

function roleAccounts(scenario: GeneratedAccountingCase): Record<RequiredRole, string> {
  const find = (role: RequiredRole) => {
    const account = scenario.chartOfAccounts.find((a) => a.role === role);
    if (account === undefined) throw new Error(`missing account role ${role}`);
    return account.code;
  };
  return {
    CASH: find('CASH'),
    BANK_FEES: find('BANK_FEES'),
    INTEREST_INCOME: find('INTEREST_INCOME'),
    ACCOUNTS_RECEIVABLE: find('ACCOUNTS_RECEIVABLE'),
    ACCOUNTS_PAYABLE: find('ACCOUNTS_PAYABLE'),
  };
}

/** Pares de dígitos adyacentes que se pueden transponer sin cambiar la cantidad de cifras. */
export function transpositionCandidates(cents: number): number[] {
  const digits = String(cents);
  const out: number[] = [];
  for (let i = 0; i < digits.length - 1; i += 1) {
    if (digits[i] === digits[i + 1]) continue;
    if (i === 0 && digits[1] === '0') continue;
    out.push(i);
  }
  return out;
}

function transpose(cents: number, index: number): number {
  const d = String(cents).split('');
  const a = d[index] ?? '0';
  d[index] = d[index + 1] ?? '0';
  d[index + 1] = a;
  return Number(d.join(''));
}

/**
 * Verificaciones del escenario después de Zod (lo que el generador necesita para que la clave
 * sea coherente). Los mensajes vuelven a la IA como diagnóstico si hay que regenerar.
 */
export function validateAccountingScenario(
  scenario: GeneratedAccountingCase,
  /** null: no se comprueba el idioma (muestra fija de desarrollo). */
  language: Language | null,
): string[] {
  const errors: string[] = [];
  for (const role of REQUIRED_ROLES) {
    const count = scenario.chartOfAccounts.filter((a) => a.role === role).length;
    if (count !== 1)
      errors.push(`exactly one account must have role ${role} (got ${String(count)})`);
  }
  const codes = new Set<string>();
  for (const account of scenario.chartOfAccounts) {
    if (codes.has(account.code)) errors.push(`account code ${account.code} is repeated`);
    codes.add(account.code);
  }
  const cash = scenario.chartOfAccounts.find((a) => a.role === 'CASH');
  const opening = scenario.openingBalances.find((b) => b.accountCode === cash?.code);
  if (cash !== undefined && (opening === undefined || opening.side !== 'DEBIT')) {
    errors.push('openingBalances must include the CASH account on the DEBIT side');
  } else if (opening !== undefined && opening.amount < 20_000) {
    errors.push('the CASH opening balance must be at least 20,000');
  }
  for (const balance of scenario.openingBalances) {
    if (!codes.has(balance.accountCode)) {
      errors.push(`opening balance account ${balance.accountCode} is not in the chart of accounts`);
    }
  }

  const weights = scenario.rubric.reduce((sum, r) => sum + r.weight, 0);
  if (weights !== 100) errors.push(`rubric weights must add up to 100 (got ${String(weights)})`);
  scenario.rubric.forEach((r, i) => {
    if (r.key !== `R-${String(i + 1)}`)
      errors.push(`rubric criterion ${String(i + 1)} must be R-${String(i + 1)}`);
  });

  const last = daysInMonth(scenario.periodMonth);
  const types = new Set<AccountingErrorType>();
  scenario.seededErrors.forEach((error, i) => {
    const expected = `E-${String(i + 1)}`;
    if (error.key !== expected)
      errors.push(`seeded error ${String(i + 1)} must have key ${expected}`);
    types.add(error.type);
    if (!error.date.startsWith(`${scenario.periodMonth}-`)) {
      errors.push(`${error.key}: date ${error.date} is outside ${scenario.periodMonth}`);
    }
    if (error.type === 'DEPOSIT_IN_TRANSIT' && dayOf(error.date) < last - 2) {
      errors.push(
        `${error.key}: a deposit in transit must be dated in the last 3 days of the month`,
      );
    }
    if (
      error.type === 'TRANSPOSITION' &&
      transpositionCandidates(toCents(error.amount)).length === 0
    ) {
      errors.push(`${error.key}: the amount has no two adjacent different digits to transpose`);
    }
    if ((error.type === 'BANK_FEE' || error.type === 'INTEREST_INCOME') && error.amount > 5_000) {
      errors.push(`${error.key}: bank fees and interest must be at most 5,000`);
    }
    if (error.amount > 200_000) errors.push(`${error.key}: the amount must be at most 200,000`);
  });
  if (types.size < 4) errors.push('use at least 4 different seeded error types');

  if (language !== null) {
    const expectedName = language === 'es' ? 'Spanish' : 'English';
    for (const [label, text] of [
      ['business context', scenario.businessContext],
      ['task', scenario.task],
      ['seeded error descriptions', scenario.seededErrors.map((e) => e.description).join(' ')],
    ] as const) {
      const detected = detectLanguage(text);
      if (detected !== null && detected !== language) {
        errors.push(`the ${label} must be written in ${expectedName}`);
      }
    }
  }
  return errors;
}

interface DraftBank {
  date: string;
  document: string;
  description: string;
  debit: number;
  credit: number;
  order: number;
  errorKey?: string;
}
interface DraftBook {
  date: string;
  document: string;
  concept: string;
  counterparty: string;
  account: string;
  debit: number;
  credit: number;
  order: number;
  /** Error sembrado que originó la línea (para derivar la clave). */
  errorKey?: string;
  /** Segunda línea de un duplicado. */
  duplicate?: boolean;
}

/**
 * Genera el dataset (determinista: misma semilla y escenario -> mismas líneas y clave). Supone un
 * escenario que ya pasó `validateAccountingScenario`.
 */
export function generateAccountingDataset(
  scenario: GeneratedAccountingCase,
  seed: number,
  language: Language,
): AccountingDataset {
  const rng = new Prng(seed);
  const t = TEXT[language];
  const accounts = roleAccounts(scenario);
  const others = scenario.chartOfAccounts.filter((a) => a.role === 'OTHER' && a.type === 'EXPENSE');
  const expenseAccount = (i: number) =>
    others[i % Math.max(1, others.length)]?.code ?? accounts.ACCOUNTS_PAYABLE;
  const last = daysInMonth(scenario.periodMonth);
  const cashOpening = scenario.openingBalances.find((b) => b.accountCode === accounts.CASH);
  const openingBalance = toCents(cashOpening?.amount ?? 0);

  const bank: DraftBank[] = [];
  const book: DraftBook[] = [];
  let order = 0;
  let checkNo = rng.int(10_200, 18_900);
  let transferNo = rng.int(300_000, 899_000);
  let depositNo = rng.int(40_000, 89_000);
  let noteNo = rng.int(1_000, 8_000);
  const nextCheck = () => `CHQ-${String((checkNo += 1))}`;
  const nextTransfer = () => `TRF-${String((transferNo += rng.int(1, 37)))}`;
  const nextDeposit = () => `DEP-${String((depositNo += rng.int(1, 19)))}`;
  const nextNote = (prefix: 'ND' | 'NC') => `${prefix}-${String((noteNo += rng.int(1, 9)))}`;

  /** Par normal: la misma operación en libro y banco (el banco la ve 0 a 2 días después). */
  const pair = (p: {
    day: number;
    document: string;
    concept: string;
    bankText: string;
    counterparty: string;
    account: string;
    inflow: boolean;
    cents: number;
  }) => {
    const bookDate = dateOf(scenario.periodMonth, p.day);
    const lag = Math.min(rng.int(0, 2), last - p.day);
    order += 1;
    book.push({
      date: bookDate,
      document: p.document,
      concept: p.concept,
      counterparty: p.counterparty,
      account: p.account,
      debit: p.inflow ? p.cents : 0,
      credit: p.inflow ? 0 : p.cents,
      order,
    });
    bank.push({
      date: addDays(bookDate, lag),
      document: p.document,
      description: `${p.bankText} ${p.document}`,
      debit: p.inflow ? 0 : p.cents,
      credit: p.inflow ? p.cents : 0,
      order,
    });
  };

  // Gastos fijos del mes (planilla quincenal, alquiler, servicios, impuestos).
  const payroll = rng.cents(18_000, 45_000);
  const fixed: { day: number; concept: string; cents: number; account: string }[] = [
    { day: 15, concept: t.payroll, cents: payroll, account: expenseAccount(0) },
    { day: Math.min(30, last - 3), concept: t.payroll, cents: payroll, account: expenseAccount(0) },
    {
      day: rng.int(1, 5),
      concept: t.rent,
      cents: rng.cents(4_000, 12_000),
      account: expenseAccount(1),
    },
    {
      day: rng.int(8, 14),
      concept: t.utilities,
      cents: rng.cents(600, 2_500),
      account: expenseAccount(2),
    },
    {
      day: rng.int(10, 17),
      concept: t.taxes,
      cents: rng.cents(3_000, 15_000),
      account: expenseAccount(3),
    },
  ];
  for (const f of fixed) {
    pair({
      day: f.day,
      document: nextTransfer(),
      concept: f.concept,
      bankText: t.bankTransferOut,
      counterparty: t.internal,
      account: f.account,
      inflow: false,
      cents: f.cents,
    });
  }

  // Cobros y pagos del giro, con el saldo siempre positivo (los cobros sostienen los pagos).
  const pairs = rng.int(NORMAL_PAIRS_MIN, NORMAL_PAIRS_MAX) - fixed.length;
  let balance = openingBalance - fixed.reduce((s, f) => s + f.cents, 0);
  const plan: { day: number; inflow: boolean; cents: number; kind: number }[] = [];
  for (let i = 0; i < pairs; i += 1) {
    const day = rng.int(1, last);
    let inflow = rng.chance(0.48);
    const cents = inflow ? rng.cents(800, 24_000) : rng.cents(300, 22_000);
    if (!inflow && balance - cents < openingBalance * 0.15) inflow = true;
    balance += inflow ? cents : -cents;
    plan.push({ day, inflow, cents, kind: rng.int(0, 1) });
  }
  for (const p of plan) {
    if (p.inflow) {
      const byCheck = p.kind === 1;
      pair({
        day: p.day,
        document: nextDeposit(),
        concept: byCheck ? t.checkDeposit : t.receipt,
        bankText: byCheck ? t.bankDeposit : t.bankTransferIn,
        counterparty: rng.pick(scenario.customers),
        account: accounts.ACCOUNTS_RECEIVABLE,
        inflow: true,
        cents: p.cents,
      });
    } else {
      const byCheck = p.kind === 1;
      pair({
        day: p.day,
        document: byCheck ? nextCheck() : nextTransfer(),
        concept: byCheck ? t.supplierCheck : t.supplierTransfer,
        bankText: byCheck ? t.bankCheck : t.bankTransferOut,
        counterparty: rng.pick(scenario.suppliers),
        account: accounts.ACCOUNTS_PAYABLE,
        inflow: false,
        cents: p.cents,
      });
    }
  }

  // Errores sembrados, con los parámetros exactos de la IA.
  const transposed = new Map<string, number>();
  for (const error of scenario.seededErrors) {
    const cents = toCents(error.amount);
    order += 1;
    const base = { date: error.date, order, errorKey: error.key };
    switch (error.type) {
      case 'OUTSTANDING_CHECK':
        book.push({
          ...base,
          document: nextCheck(),
          concept: t.supplierCheck,
          counterparty: rng.pick(scenario.suppliers),
          account: accounts.ACCOUNTS_PAYABLE,
          debit: 0,
          credit: cents,
        });
        break;
      case 'DEPOSIT_IN_TRANSIT':
        book.push({
          ...base,
          document: nextDeposit(),
          concept: t.receipt,
          counterparty: rng.pick(scenario.customers),
          account: accounts.ACCOUNTS_RECEIVABLE,
          debit: cents,
          credit: 0,
        });
        break;
      case 'BANK_FEE': {
        const document = nextNote('ND');
        bank.push({
          ...base,
          document,
          description: `${t.bankFee} ${document}`,
          debit: cents,
          credit: 0,
        });
        break;
      }
      case 'INTEREST_INCOME': {
        const document = nextNote('NC');
        bank.push({
          ...base,
          document,
          description: `${t.interest} ${document}`,
          debit: 0,
          credit: cents,
        });
        break;
      }
      case 'DUPLICATE_ENTRY': {
        const document = nextTransfer();
        const counterparty = rng.pick(scenario.suppliers);
        const line = {
          ...base,
          document,
          concept: t.supplierTransfer,
          counterparty,
          account: accounts.ACCOUNTS_PAYABLE,
          debit: 0,
          credit: cents,
        };
        book.push(line);
        order += 1;
        book.push({ ...line, order, duplicate: true });
        bank.push({
          ...base,
          document,
          description: `${t.bankTransferOut} ${document}`,
          debit: cents,
          credit: 0,
        });
        break;
      }
      case 'TRANSPOSITION': {
        const candidates = transpositionCandidates(cents);
        const wrong = transpose(cents, rng.pick(candidates));
        transposed.set(error.key, wrong);
        const document = nextDeposit();
        book.push({
          ...base,
          document,
          concept: t.receipt,
          counterparty: rng.pick(scenario.customers),
          account: accounts.ACCOUNTS_RECEIVABLE,
          debit: wrong,
          credit: 0,
        });
        bank.push({
          ...base,
          document,
          description: `${t.bankTransferIn} ${document}`,
          debit: 0,
          credit: cents,
        });
        break;
      }
    }
  }

  // Orden cronológico estable y referencias consecutivas.
  const byDate = <T extends { date: string; order: number }>(a: T, b: T) =>
    a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1;
  bank.sort(byDate);
  book.sort(byDate);
  let bankBalance = openingBalance;
  const bankLines: BankLine[] = bank.map((l, i) => {
    bankBalance += l.credit - l.debit;
    return {
      ref: `BK-${pad4(i + 1)}`,
      date: l.date,
      document: l.document,
      description: l.description,
      debit: l.debit,
      credit: l.credit,
      balance: bankBalance,
    };
  });
  let bookBalance = openingBalance;
  const bookLines: BookLine[] = book.map((l, i) => {
    bookBalance += l.debit - l.credit;
    return {
      ref: `LB-${pad4(i + 1)}`,
      date: l.date,
      document: l.document,
      concept: l.concept,
      counterparty: l.counterparty,
      account: l.account,
      debit: l.debit,
      credit: l.credit,
      balance: bookBalance,
    };
  });

  const key = deriveAccountingKey({
    scenario,
    seed,
    accounts,
    bank,
    bankLines,
    book,
    bookLines,
    transposed,
    bankClosing: bankBalance,
    bookClosing: bookBalance,
  });
  return { seed, openingBalance, bank: bankLines, book: bookLines, key };
}

function deriveAccountingKey(input: {
  scenario: GeneratedAccountingCase;
  seed: number;
  accounts: Record<RequiredRole, string>;
  bank: DraftBank[];
  bankLines: BankLine[];
  book: DraftBook[];
  bookLines: BookLine[];
  transposed: Map<string, number>;
  bankClosing: number;
  bookClosing: number;
}): AccountingAnswerKey {
  const { scenario, accounts } = input;
  const bookRefs = (key: string) =>
    input.book.flatMap((l, i) =>
      l.errorKey === key ? [{ line: l, ref: input.bookLines[i]?.ref ?? '' }] : [],
    );
  const bankRef = (key: string) => {
    const i = input.bank.findIndex((l) => l.errorKey === key);
    return input.bankLines[i]?.ref ?? '';
  };
  const entry = (
    error: SeededAccountingError,
    debit: string,
    credit: string,
    cents: number,
    memo: string,
  ) => ({
    errorKey: error.key,
    memo,
    lines: [
      { account: debit, debit: toUnits(cents), credit: 0 },
      { account: credit, debit: 0, credit: toUnits(cents) },
    ],
  });
  const items: AccountingAnswerKey['reconciliationItems'] = [];
  const entries: AccountingAnswerKey['adjustingEntries'] = [];
  let bankAdjust = 0;
  for (const error of scenario.seededErrors) {
    const cents = toCents(error.amount);
    const book = bookRefs(error.key);
    switch (error.type) {
      case 'OUTSTANDING_CHECK': {
        const ref = book[0]?.ref ?? '';
        items.push({
          errorKey: error.key,
          kind: error.type,
          side: 'BANK',
          transactionRef: ref,
          acceptedRefs: [ref],
          amount: error.amount,
        });
        bankAdjust -= cents;
        break;
      }
      case 'DEPOSIT_IN_TRANSIT': {
        const ref = book[0]?.ref ?? '';
        items.push({
          errorKey: error.key,
          kind: error.type,
          side: 'BANK',
          transactionRef: ref,
          acceptedRefs: [ref],
          amount: error.amount,
        });
        bankAdjust += cents;
        break;
      }
      case 'BANK_FEE': {
        const ref = bankRef(error.key);
        items.push({
          errorKey: error.key,
          kind: error.type,
          side: 'BOOK',
          transactionRef: ref,
          acceptedRefs: [ref],
          amount: error.amount,
        });
        entries.push(entry(error, accounts.BANK_FEES, accounts.CASH, cents, error.description));
        break;
      }
      case 'INTEREST_INCOME': {
        const ref = bankRef(error.key);
        items.push({
          errorKey: error.key,
          kind: error.type,
          side: 'BOOK',
          transactionRef: ref,
          acceptedRefs: [ref],
          amount: error.amount,
        });
        entries.push(
          entry(error, accounts.CASH, accounts.INTEREST_INCOME, cents, error.description),
        );
        break;
      }
      case 'DUPLICATE_ENTRY': {
        const refs = book.map((b) => b.ref);
        const second = book.find((b) => b.line.duplicate === true)?.ref ?? refs.at(-1) ?? '';
        items.push({
          errorKey: error.key,
          kind: error.type,
          side: 'BOOK',
          transactionRef: second,
          acceptedRefs: refs,
          amount: error.amount,
        });
        entries.push(
          entry(error, accounts.CASH, accounts.ACCOUNTS_PAYABLE, cents, error.description),
        );
        break;
      }
      case 'TRANSPOSITION': {
        const wrong = input.transposed.get(error.key) ?? cents;
        const diff = cents - wrong;
        const ref = book[0]?.ref ?? '';
        items.push({
          errorKey: error.key,
          kind: error.type,
          side: 'BOOK',
          transactionRef: ref,
          acceptedRefs: [ref, bankRef(error.key)],
          amount: toUnits(Math.abs(diff)),
        });
        entries.push(
          diff > 0
            ? entry(error, accounts.CASH, accounts.ACCOUNTS_RECEIVABLE, diff, error.description)
            : entry(error, accounts.ACCOUNTS_RECEIVABLE, accounts.CASH, -diff, error.description),
        );
        break;
      }
    }
  }
  return {
    kind: 'ACCOUNTING',
    seed: input.seed,
    currency: scenario.currency,
    bankLines: input.bankLines.length,
    bookLines: input.bookLines.length,
    bankClosingBalance: toUnits(input.bankClosing),
    bookClosingBalance: toUnits(input.bookClosing),
    adjustedBalance: toUnits(input.bankClosing + bankAdjust),
    reconciliationItems: items,
    adjustingEntries: entries,
  };
}

/** Diferencia encontrada por el conciliador de referencia. */
export interface DetectedDifference {
  kind: AccountingErrorType;
  ref: string;
  refs: string[];
  /** Ajuste en centavos con signo (sobre el lado que corresponde). */
  cents: number;
}

/**
 * Conciliador de referencia: empareja banco y libro por número de documento, como lo haría un
 * contador con BUSCARX. Sirve para comprobar que cada error sembrado es detectable desde los datos
 * (y solo esos), sin mirar los parámetros de la IA.
 */
export function reconcileAccounting(
  dataset: Pick<AccountingDataset, 'bank' | 'book'>,
): DetectedDifference[] {
  const bankByDoc = new Map<string, BankLine[]>();
  const bookByDoc = new Map<string, BookLine[]>();
  for (const l of dataset.bank)
    bankByDoc.set(l.document, [...(bankByDoc.get(l.document) ?? []), l]);
  for (const l of dataset.book)
    bookByDoc.set(l.document, [...(bookByDoc.get(l.document) ?? []), l]);
  const out: DetectedDifference[] = [];
  for (const [doc, books] of bookByDoc) {
    const banks = bankByDoc.get(doc) ?? [];
    const first = books[0];
    if (first === undefined) continue;
    const bookAmount = (l: BookLine) => l.debit - l.credit;
    const bankAmount = (l: BankLine) => l.credit - l.debit;
    if (banks.length === 0 && books.length === 1) {
      out.push(
        bookAmount(first) < 0
          ? {
              kind: 'OUTSTANDING_CHECK',
              ref: first.ref,
              refs: [first.ref],
              cents: bookAmount(first),
            }
          : {
              kind: 'DEPOSIT_IN_TRANSIT',
              ref: first.ref,
              refs: [first.ref],
              cents: bookAmount(first),
            },
      );
      continue;
    }
    const bankLine = banks[0];
    if (bankLine === undefined || banks.length !== 1) {
      out.push({
        kind: 'DUPLICATE_ENTRY',
        ref: 'UNEXPECTED',
        refs: books.map((b) => b.ref),
        cents: 0,
      });
      continue;
    }
    if (books.length === 2 && books.every((b) => bookAmount(b) === bankAmount(bankLine))) {
      const second = books[1] ?? first;
      out.push({
        kind: 'DUPLICATE_ENTRY',
        ref: second.ref,
        refs: books.map((b) => b.ref),
        cents: -bookAmount(second),
      });
      continue;
    }
    if (books.length === 1 && bookAmount(first) !== bankAmount(bankLine)) {
      out.push({
        kind: 'TRANSPOSITION',
        ref: first.ref,
        refs: [first.ref, bankLine.ref],
        cents: bankAmount(bankLine) - bookAmount(first),
      });
      continue;
    }
    if (books.length !== 1) {
      out.push({
        kind: 'DUPLICATE_ENTRY',
        ref: 'UNEXPECTED',
        refs: books.map((b) => b.ref),
        cents: 0,
      });
    }
  }
  for (const [doc, banks] of bankByDoc) {
    if (bookByDoc.has(doc)) continue;
    for (const l of banks) {
      out.push(
        l.debit > 0
          ? { kind: 'BANK_FEE', ref: l.ref, refs: [l.ref], cents: -l.debit }
          : { kind: 'INTEREST_INCOME', ref: l.ref, refs: [l.ref], cents: l.credit },
      );
    }
  }
  return out;
}

/**
 * Verificación de coherencia (sin runner): cada error sembrado aparece una sola vez y es detectable
 * por el conciliador de referencia, no hay diferencias extra, los saldos ajustados cuadran y la
 * clave coincide con los datos.
 */
export function checkAccountingDataset(
  scenario: GeneratedAccountingCase,
  dataset: AccountingDataset,
): string[] {
  const errors: string[] = [];
  const detected = reconcileAccounting(dataset);
  const { key } = dataset;
  if (key.reconciliationItems.length !== scenario.seededErrors.length) {
    errors.push('the key does not have one item per seeded error');
  }
  const used = new Set<number>();
  for (const item of key.reconciliationItems) {
    const matches = detected
      .map((d, i) => ({ d, i }))
      .filter(({ d }) => d.kind === item.kind && d.ref === item.transactionRef);
    if (matches.length !== 1) {
      errors.push(`${item.errorKey} (${item.kind}) is not detectable exactly once in the data`);
      continue;
    }
    const match = matches[0];
    if (match === undefined) continue;
    used.add(match.i);
    if (Math.abs(match.d.cents) !== toCents(item.amount)) {
      errors.push(`${item.errorKey}: the key amount does not match the data`);
    }
  }
  if (used.size !== detected.length) {
    errors.push(`the data has ${String(detected.length - used.size)} unexpected differences`);
  }
  // Saldos: banco ajustado = libros ajustados = saldo conciliado de la clave.
  const bankClosing = dataset.bank.at(-1)?.balance ?? dataset.openingBalance;
  const bookClosing = dataset.book.at(-1)?.balance ?? dataset.openingBalance;
  let bankAdjusted = bankClosing;
  let bookAdjusted = bookClosing;
  for (const d of detected) {
    if (d.kind === 'OUTSTANDING_CHECK' || d.kind === 'DEPOSIT_IN_TRANSIT') bankAdjusted += d.cents;
    else bookAdjusted += d.cents;
  }
  if (bankAdjusted !== bookAdjusted)
    errors.push('the adjusted bank and book balances do not match');
  if (toCents(key.adjustedBalance) !== bankAdjusted)
    errors.push('the key adjusted balance is wrong');
  if (
    toCents(key.bankClosingBalance) !== bankClosing ||
    toCents(key.bookClosingBalance) !== bookClosing
  ) {
    errors.push('the key closing balances do not match the data');
  }
  // Asientos: cada uno cuadra y el efecto neto en caja es el ajuste de libros.
  const cash = scenario.chartOfAccounts.find((a) => a.role === 'CASH')?.code;
  let cashEffect = 0;
  for (const entry of key.adjustingEntries) {
    const debit = entry.lines.reduce((s, l) => s + toCents(l.debit), 0);
    const credit = entry.lines.reduce((s, l) => s + toCents(l.credit), 0);
    if (debit !== credit) errors.push(`${entry.errorKey}: the adjusting entry does not balance`);
    for (const l of entry.lines) {
      if (l.account === cash) cashEffect += toCents(l.debit) - toCents(l.credit);
    }
  }
  if (bookClosing + cashEffect !== bookAdjusted) {
    errors.push('the adjusting entries do not bring the book to the reconciled balance');
  }
  if (
    dataset.bank.length + dataset.book.length < 200 ||
    dataset.bank.length + dataset.book.length > 320
  ) {
    errors.push('the dataset size is out of range');
  }
  return errors;
}
