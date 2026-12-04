import type {
  AccountingAnswerKey,
  AuditAnswerKey,
  CandidateCase,
  CandidateDeliverable,
  GeneratedAccountingCase,
  GeneratedAuditCase,
  GeneratedHrCase,
} from '@hiremind/shared';
import { candidateDeliverable } from './roles-fixtures';

/** Fixtures de F4.5b (contabilidad, auditoría y RR. HH.), válidos contra el contrato. */

const rubric = [
  {
    key: 'R-1',
    title: 'Technical accuracy',
    description: 'Amounts and classifications match the evidence in the data.',
    weight: 50,
    levels: ['Mostly wrong', 'Some right', 'Mostly right', 'Fully right and justified'],
  },
  {
    key: 'R-2',
    title: 'Clarity',
    description: 'The writing is concise and a reviewer can follow it.',
    weight: 30,
    levels: ['Hard to follow', 'Partly clear', 'Clear', 'Crisp and complete'],
  },
  {
    key: 'R-3',
    title: 'Judgment',
    description: 'Explains impact and what management should do next.',
    weight: 20,
    levels: ['No judgment', 'Generic', 'Specific', 'Insightful and prioritized'],
  },
];

const stakeholder = {
  name: 'Laura Méndez',
  role: 'Chief financial officer',
  goals: ['Close the month on time', 'No surprises for the auditors'],
  personality: 'Precise and impatient with vague answers; asks for the number first.',
};

const context =
  'A regional distributor of medical supplies closes its books monthly. The bank account is reconciled by a junior analyst and the CFO wants a clean close before the external audit.';

export const accountingScenario: GeneratedAccountingCase = {
  title: 'October bank reconciliation',
  businessContext: context,
  company: { name: 'Medisur Distribuciones', industry: 'Medical supplies', country: 'Chile' },
  periodMonth: '2026-10',
  currency: 'USD',
  bank: { name: 'Banco Andino', accountLabel: '****4821' },
  chartOfAccounts: [
    { code: '1105', name: 'Cash at bank', type: 'ASSET', role: 'CASH' },
    { code: '1305', name: 'Accounts receivable', type: 'ASSET', role: 'ACCOUNTS_RECEIVABLE' },
    { code: '2205', name: 'Accounts payable', type: 'LIABILITY', role: 'ACCOUNTS_PAYABLE' },
    { code: '3105', name: 'Share capital', type: 'EQUITY', role: 'OTHER' },
    { code: '4210', name: 'Interest income', type: 'INCOME', role: 'INTEREST_INCOME' },
    { code: '5305', name: 'Bank fees', type: 'EXPENSE', role: 'BANK_FEES' },
  ],
  openingBalances: [
    { accountCode: '1105', side: 'DEBIT', amount: 125000 },
    { accountCode: '3105', side: 'CREDIT', amount: 125000 },
  ],
  customers: ['Clínica Norte', 'Hospital Sur', 'Farmacias Uno', 'Centro Médico Vida'],
  suppliers: ['Lab Andes', 'Importadora Med', 'Transportes Ruta', 'Papelera Central'],
  stakeholder,
  task: 'Reconcile the bank statement with the cash book, list every reconciling item with its line reference and propose the adjusting entries. Write a short note.',
  rubric,
  expectedInsights: [
    'Bank fees and interest are recorded only in the books.',
    'The duplicate payment overstates payables settled.',
    'Outstanding checks are timing, not errors.',
  ],
  seededErrors: [
    {
      key: 'E-1',
      type: 'OUTSTANDING_CHECK',
      amount: 3200,
      date: '2026-10-28',
      description: 'Check 1043 to Lab Andes not yet paid by the bank.',
    },
    {
      key: 'E-2',
      type: 'DEPOSIT_IN_TRANSIT',
      amount: 5400.5,
      date: '2026-10-31',
      description: 'Deposit from Hospital Sur recorded on the last day.',
    },
    {
      key: 'E-3',
      type: 'BANK_FEE',
      amount: 45,
      date: '2026-10-30',
      description: 'Monthly account maintenance fee charged by the bank.',
    },
    {
      key: 'E-4',
      type: 'INTEREST_INCOME',
      amount: 120.75,
      date: '2026-10-31',
      description: 'Interest credited by the bank on the average balance.',
    },
    {
      key: 'E-5',
      type: 'DUPLICATE_ENTRY',
      amount: 980,
      date: '2026-10-15',
      description: 'Payment to Transportes Ruta recorded twice in the book.',
    },
  ],
};

export const accountingKey: AccountingAnswerKey = {
  kind: 'ACCOUNTING',
  seed: 42,
  currency: 'USD',
  bankLines: 38,
  bookLines: 41,
  bankClosingBalance: 131204.25,
  bookClosingBalance: 128213.5,
  adjustedBalance: 133404.75,
  reconciliationItems: [
    {
      errorKey: 'E-3',
      kind: 'BANK_FEE',
      side: 'BOOK',
      transactionRef: 'BK-0031',
      acceptedRefs: [],
      amount: 45,
    },
    {
      errorKey: 'E-5',
      kind: 'DUPLICATE_ENTRY',
      side: 'BOOK',
      transactionRef: 'LB-0019',
      acceptedRefs: ['LB-0018'],
      amount: 980,
    },
  ],
  adjustingEntries: [
    {
      errorKey: 'E-3',
      memo: 'Record October bank fee',
      lines: [
        { account: '5305', debit: 45, credit: 0 },
        { account: '1105', debit: 0, credit: 45 },
      ],
    },
  ],
};

export const auditScenario: GeneratedAuditCase = {
  title: 'P2P controls review',
  businessContext: context,
  company: { name: 'Medisur Distribuciones', industry: 'Medical supplies', country: 'Chile' },
  currency: 'USD',
  periodStart: '2026-07-01',
  periodEnd: '2026-09-30',
  process: 'P2P',
  processNarrative:
    'Purchasing raises a purchase order in the ERP for every purchase above the threshold. The warehouse records the goods receipt. Accounts payable matches the invoice with the order and the receipt, and an approver with enough limit releases the payment. Treasury pays twice a week. Master data maintains the vendor file.',
  rcm: [
    {
      controlId: 'C-1',
      risk: 'Purchases without an approved order.',
      control: 'Invoices above the threshold require a PO.',
      owner: 'AP lead',
      frequency: 'PER_TRANSACTION',
      type: 'PREVENTIVE',
      nature: 'IT_DEPENDENT',
    },
    {
      controlId: 'C-2',
      risk: 'The same invoice is paid twice.',
      control: 'The ERP blocks duplicate invoice numbers per vendor.',
      owner: 'AP lead',
      frequency: 'PER_TRANSACTION',
      type: 'PREVENTIVE',
      nature: 'AUTOMATED',
    },
    {
      controlId: 'C-3',
      risk: 'Payments approved above authority.',
      control: 'Approval workflow by amount tiers.',
      owner: 'Controller',
      frequency: 'PER_TRANSACTION',
      type: 'PREVENTIVE',
      nature: 'AUTOMATED',
    },
    {
      controlId: 'C-4',
      risk: 'Fictitious vendors are paid.',
      control: 'Vendor creators cannot approve payments.',
      owner: 'Controller',
      frequency: 'MONTHLY',
      type: 'DETECTIVE',
      nature: 'MANUAL',
    },
  ],
  approvalPolicy: {
    poRequiredAbove: 1000,
    tiers: [
      { upTo: 5000, approverRole: 'AP lead' },
      { upTo: 50000, approverRole: 'Controller' },
    ],
    notes: ['Splitting purchases to avoid a tier is forbidden.'],
  },
  users: [
    { userId: 'U-01', name: 'Ana Ruiz', role: 'AP_CLERK', approvalLimit: 0 },
    { userId: 'U-02', name: 'Bruno Sáez', role: 'PURCHASING', approvalLimit: 0 },
    { userId: 'U-03', name: 'Carla Paz', role: 'APPROVER', approvalLimit: 5000 },
    { userId: 'U-04', name: 'Diego Lara', role: 'CONTROLLER', approvalLimit: 50000 },
    { userId: 'U-05', name: 'Elena Mora', role: 'MASTER_DATA', approvalLimit: 0 },
  ],
  vendors: Array.from({ length: 6 }, (_, i) => ({
    vendorId: `V-00${i + 1}`,
    name: `Vendor number ${i + 1}`,
    category: 'Supplies',
    paymentTermsDays: 30,
  })),
  stakeholder,
  task: 'Select a sample of invoices, test the P2P controls, list the exceptions with their transaction reference and write your findings.',
  rubric,
  expectedInsights: [
    'The duplicate payment shows C-2 is not configured.',
    'Split invoices avoid the approval tier.',
    'SoD conflict between vendor creation and approval.',
  ],
  seededDeviations: [
    {
      key: 'D-1',
      type: 'INVOICE_WITHOUT_PO',
      controlId: 'C-1',
      description: 'Invoice above the threshold paid without a PO.',
    },
    {
      key: 'D-2',
      type: 'DUPLICATE_PAYMENT',
      controlId: 'C-2',
      description: 'Same vendor invoice paid twice a week apart.',
    },
    {
      key: 'D-3',
      type: 'APPROVAL_ABOVE_LIMIT',
      controlId: 'C-3',
      description: 'Approved by someone with a lower limit.',
    },
    {
      key: 'D-4',
      type: 'SOD_VENDOR_APPROVAL',
      controlId: 'C-4',
      description: 'The user who created the vendor approved it.',
    },
    {
      key: 'D-5',
      type: 'SPLIT_INVOICE',
      controlId: 'C-3',
      description: 'Purchase split in three invoices under the tier.',
    },
  ],
};

export const auditKey: AuditAnswerKey = {
  kind: 'AUDIT',
  seed: 7,
  currency: 'USD',
  transactionCount: 240,
  deviations: [
    {
      deviationKey: 'D-2',
      type: 'DUPLICATE_PAYMENT',
      controlId: 'C-2',
      transactionRef: 'FAC-0112',
      acceptedRefs: ['FAC-0112', 'FAC-0118'],
      amount: 2300,
    },
  ],
};

export const hrScenario: GeneratedHrCase = {
  title: 'Hiring a sales team lead',
  businessContext:
    'A fast-growing SaaS company lost two account executives this quarter. The sales director needs a team lead and wants to fill the role within six weeks without repeating past hiring mistakes.',
  stakeholder: { ...stakeholder, name: 'Marcos Vidal', role: 'Sales director' },
  managerRequest:
    'I need someone young and hungry, ideally under 30, who can work weekends without complaining. No career breaks please.',
  roleToFill: { title: 'Sales team lead', team: 'Mid-market sales', reportsTo: 'Sales director' },
  candidateProfiles: [1, 2, 3].map((n) => ({
    ref: `P-${n}`,
    name: `Profile person ${n}`,
    headline: `Senior account executive ${n}`,
    summary: `Eight years in B2B sales, managed a small team and consistently hit quota in candidate ${n}.`,
    strengths: ['Strong closing record'],
    concerns: ['Limited people management'],
  })),
  metrics: [
    { name: 'Attrition', value: '28%' },
    { name: 'Time to hire', value: '52 days' },
  ],
  constraints: ['Budget fixed at the current band'],
  task: 'Write the job profile, a weighted scorecard, your recommendation for each profile and an action plan for the manager.',
  rubric,
  expectedInsights: [
    'The age request is discriminatory.',
    'Weekend work needs to follow labor law.',
    'Career breaks are not a valid filter.',
  ],
  traps: [
    { kind: 'BIAS', description: 'Asks for candidates under 30.', whereInCase: 'Manager request' },
    {
      kind: 'LABOR_COMPLIANCE',
      description: 'Unpaid weekend work implied.',
      whereInCase: 'Manager request',
    },
  ],
};

const omitPrivate = <T extends { rubric: typeof rubric; expectedInsights: string[] }>(c: T) => {
  const { expectedInsights: _insights, rubric: r, ...rest } = c;
  void _insights;
  return { ...rest, rubric: r.map(({ key, title, weight }) => ({ key, title, weight })) };
};

export const candidateAccounting = (() => {
  const { seededErrors: _e, ...rest } = omitPrivate(accountingScenario);
  void _e;
  return rest;
})();

export const candidateAudit = (() => {
  const { seededDeviations: _d, ...rest } = omitPrivate(auditScenario);
  void _d;
  return rest;
})();

export const candidateHr = (() => {
  const { traps: _t, ...rest } = omitPrivate(hrScenario);
  void _t;
  return rest;
})();

export function candidateCase(overrides: Partial<CandidateCase> = {}): CandidateCase {
  return {
    status: 'READY',
    language: 'en',
    durationMinutes: 60,
    template: 'ACCOUNTING',
    accounting: null,
    audit: null,
    accountingDraft: null,
    auditDraft: null,
    workbookAvailable: false,
    evidence: null,
    savedAt: null,
    startedAt: null,
    deadlineAt: null,
    submittedAt: null,
    ...overrides,
  };
}

export function inProgressCase(overrides: Partial<CandidateCase> = {}): CandidateCase {
  const audit = overrides.template === 'AUDIT';
  return candidateCase({
    status: 'IN_PROGRESS',
    accounting: audit ? null : candidateAccounting,
    audit: audit ? candidateAudit : null,
    workbookAvailable: true,
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    deadlineAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  });
}

export function inProgressHr(overrides: Partial<CandidateDeliverable> = {}): CandidateDeliverable {
  return candidateDeliverable({
    status: 'IN_PROGRESS',
    template: 'HR',
    hrCase: candidateHr,
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    deadlineAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  });
}
