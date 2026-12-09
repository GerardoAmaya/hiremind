import { z } from 'zod';
import { challengeDetailSchema } from './challenge.js';
import {
  candidateProductCaseSchema,
  productCaseViewSchema,
  productDeliverableDraftSchema,
  qaChallengeViewSchema,
  rubricCriterionSchema,
  stakeholderSchema,
} from './roles.js';

/**
 * Contrato de F4.5b · Finanzas y control (ACCOUNTING, AUDIT) y recursos humanos (HR).
 * Ver docs/plan.md "Tipos de reto" y "Mecánica de los CASE de finanzas".
 *
 * ACCOUNTING y AUDIT (tipo CASE, la prueba técnica es en Excel):
 * - La IA genera SOLO el escenario (empresa, periodo, catálogo de cuentas o RCM, política, tarea,
 *   rúbrica) y los errores/desviaciones sembrados como parámetros. Nunca escribe las filas.
 * - La API genera el dataset de forma determinista (semilla + escenario), siembra los errores,
 *   deriva la clave de respuestas y arma el `.xlsx` (hojas de datos + instrucciones). La clave es
 *   coherente por construcción; una verificación en código (sin runner) comprueba que cada error
 *   aparece una sola vez y es detectable y que los totales cuadran. Si falla, regenera (máx. 3).
 * - El `.xlsx` vive en R2 (URL firmada corta); la clave se cifra con AES-256-GCM (AAD = id del
 *   reto) y nunca sale hacia el candidato.
 * - El candidato descarga el Excel, lo trabaja en su propio Excel, entrega respuestas
 *   estructuradas (calificación determinista contra la clave en F5, con tolerancia en montos) y
 *   sube su Excel de trabajo como evidencia (`.xlsx` sin macros, <= CASE_EVIDENCE_MAX_BYTES). El
 *   servidor lo lee sin ejecutar nada y guarda solo señales de método.
 *
 * HR (tipo DELIVERABLE): como PRODUCT. Mismas rutas /v1/candidate/deliverable; el cuerpo se valida
 * según la plantilla del reto (productDeliverable* o hrDeliverable*).
 *
 * Rutas nuevas del candidato (cookie hm_cs), solo para retos CASE:
 * - GET  /v1/candidate/case            -> 200 candidateCase | 404 (la vacante no tiene reto CASE)
 * - POST /v1/candidate/case/start      -> 200 candidateCase (idempotente; 409 si aún no puede)
 * - GET  /v1/candidate/case/workbook   -> 200 signedUrl (expira en SIGNED_URL_TTL_SECONDS)
 *     409 si no inició.
 * - PUT  /v1/candidate/case/draft      body accountingCaseAnswersDraft | auditCaseAnswersDraft
 *     (según la plantilla) -> 200 { savedAt }. 409 si no inició, venció o ya entregó.
 * - POST /v1/candidate/case/evidence   multipart, campo `workbook` (.xlsx) -> 200 caseEvidenceView
 *     413 si pasa CASE_EVIDENCE_MAX_BYTES; 415 si no es un .xlsx válido (macros, extensión, zip
 *     inválido o peligroso); 409 si venció o ya entregó.
 * - POST /v1/candidate/case/submit     body accountingCaseAnswers | auditCaseAnswers -> 200 candidateCase
 *
 * Rutas nuevas del reclutador (cookie hm_at, OWNER o RECRUITER):
 * - GET  /v1/orgs/:orgId/jobs/:jobId/challenge/workbook -> 200 signedUrl | 404
 * El detalle (GET .../challenge) trae además `accounting`, `audit` y `hr` (null si no aplica).
 */

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

export const caseTemplateSchema = z.enum(['ACCOUNTING', 'AUDIT']);
export type CaseTemplate = z.infer<typeof caseTemplateSchema>;

export const deliverableTemplateSchema = z.enum(['PRODUCT', 'HR']);
export type DeliverableTemplate = z.infer<typeof deliverableTemplateSchema>;

/** Errores (contabilidad) o desviaciones (auditoría) sembrados por caso. */
export const CASE_MIN_SEEDED = 5;
export const CASE_MAX_SEEDED = 8;
/** Excel de trabajo del candidato (solo .xlsx). */
export const CASE_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
/** Tolerancia absoluta al comparar montos con la clave (en unidades de la moneda). */
export const CASE_AMOUNT_TOLERANCE = 1;

/** Monto positivo con a lo sumo 2 decimales (unidades de la moneda, no centavos). */
const money = z
  .number()
  .positive()
  .max(1_000_000_000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { error: 'max 2 decimals' });
/** Monto >= 0 con a lo sumo 2 decimales. */
const moneyOrZero = z
  .number()
  .min(0)
  .max(1_000_000_000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { error: 'max 2 decimals' });

const companySchema = z.object({
  name: z.string().min(2).max(80),
  industry: z.string().min(2).max(80),
  country: z.string().min(2).max(60),
});

const metricSchema = z.object({
  name: z.string().min(2).max(80),
  value: z.string().min(1).max(60),
  note: z.string().max(200).optional(),
});

/** Lo que ve el candidato de la rúbrica: títulos y pesos, nunca los descriptores. */
const candidateRubricSchema = z.array(
  z.object({ key: z.string(), title: z.string(), weight: z.number() }),
);

// ---------------------------------------------------------------------------------------------
// ACCOUNTING: escenario (salida de la IA)
// ---------------------------------------------------------------------------------------------

export const accountTypeSchema = z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']);

/**
 * Rol de la cuenta en la conciliación. CASH, BANK_FEES, INTEREST_INCOME, ACCOUNTS_RECEIVABLE y
 * ACCOUNTS_PAYABLE aparecen exactamente una vez; el resto es OTHER.
 */
export const accountRoleSchema = z.enum([
  'CASH',
  'BANK_FEES',
  'INTEREST_INCOME',
  'ACCOUNTS_RECEIVABLE',
  'ACCOUNTS_PAYABLE',
  'OTHER',
]);

export const accountSchema = z.object({
  code: z.string().regex(/^\d{3,8}$/),
  name: z.string().min(3).max(80),
  type: accountTypeSchema,
  role: accountRoleSchema,
});

/** Tipos de diferencia de una conciliación bancaria (también los usa el candidato). */
export const accountingErrorTypeSchema = z.enum([
  'OUTSTANDING_CHECK', // cheque emitido en libros que el banco aún no paga
  'DEPOSIT_IN_TRANSIT', // depósito registrado en libros que el banco aún no acredita
  'BANK_FEE', // comisión del banco no registrada en libros
  'INTEREST_INCOME', // interés abonado por el banco no registrado en libros
  'DUPLICATE_ENTRY', // pago registrado dos veces en libros
  'TRANSPOSITION', // cobro registrado en libros con dígitos transpuestos
]);
export type AccountingErrorType = z.infer<typeof accountingErrorTypeSchema>;

export const seededAccountingErrorSchema = z.object({
  key: z.string().regex(/^E-\d$/),
  type: accountingErrorTypeSchema,
  /** Monto correcto de la operación (en TRANSPOSITION, el que muestra el banco). */
  amount: money,
  date: z.iso.date(),
  description: z.string().min(10).max(400),
});
export type SeededAccountingError = z.infer<typeof seededAccountingErrorSchema>;

export const generatedAccountingCaseSchema = z.object({
  title: z.string().min(3).max(120),
  businessContext: z.string().min(80).max(3000),
  company: companySchema,
  /** Mes conciliado, YYYY-MM. */
  periodMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  bank: z.object({
    name: z.string().min(2).max(80),
    /** Cuenta enmascarada (p. ej. ****4821). */
    accountLabel: z.string().regex(/^[A-Za-z0-9*#\- ]{4,30}$/),
  }),
  chartOfAccounts: z.array(accountSchema).min(6).max(25),
  /** Saldos de apertura del mes. La cuenta CASH es el saldo inicial de libros y de banco. */
  openingBalances: z
    .array(
      z.object({
        accountCode: z.string().regex(/^\d{3,8}$/),
        side: z.enum(['DEBIT', 'CREDIT']),
        amount: money,
      }),
    )
    .min(1)
    .max(25),
  /** Nombres ficticios para las líneas generadas. */
  customers: z.array(z.string().min(2).max(80)).min(4).max(15),
  suppliers: z.array(z.string().min(2).max(80)).min(4).max(15),
  /** Quien interpreta el avatar en la defensa por voz (CFO o contralor). */
  stakeholder: stakeholderSchema,
  task: z.string().min(40).max(1500),
  /** Rúbrica de la nota NIIF (parte redactada). */
  rubric: z.array(rubricCriterionSchema).min(3).max(6),
  expectedInsights: z.array(z.string().min(10).max(300)).min(3).max(10),
  seededErrors: z.array(seededAccountingErrorSchema).min(CASE_MIN_SEEDED).max(CASE_MAX_SEEDED),
});
export type GeneratedAccountingCase = z.infer<typeof generatedAccountingCaseSchema>;

// ---------------------------------------------------------------------------------------------
// AUDIT: escenario (salida de la IA)
// ---------------------------------------------------------------------------------------------

/** Proceso auditado. Hoy el generador de datos cubre P2P; O2C, R2R, inventarios e ITGC después. */
export const auditProcessSchema = z.enum(['P2P']);

export const auditUserRoleSchema = z.enum([
  'AP_CLERK',
  'PURCHASING',
  'APPROVER',
  'TREASURY',
  'MASTER_DATA',
  'CONTROLLER',
]);

export const rcmRowSchema = z.object({
  controlId: z.string().regex(/^C-\d{1,2}$/),
  risk: z.string().min(10).max(400),
  control: z.string().min(10).max(600),
  owner: z.string().min(2).max(80),
  frequency: z.enum(['PER_TRANSACTION', 'DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY']),
  type: z.enum(['PREVENTIVE', 'DETECTIVE']),
  nature: z.enum(['MANUAL', 'AUTOMATED', 'IT_DEPENDENT']),
});
export type RcmRow = z.infer<typeof rcmRowSchema>;

/** Desviaciones de control de un P2P (también las usa el candidato). */
export const auditDeviationTypeSchema = z.enum([
  'INVOICE_WITHOUT_PO', // factura sobre el umbral sin orden de compra
  'DUPLICATE_PAYMENT', // misma factura del proveedor pagada dos veces
  'APPROVAL_ABOVE_LIMIT', // aprobada por alguien con límite menor al monto
  'SOD_VENDOR_APPROVAL', // quien creó al proveedor aprobó su pago
  'PAYMENT_BEFORE_RECEIPT', // pagada antes de recibir los bienes
  'SPLIT_INVOICE', // compra partida en facturas bajo el límite de aprobación
]);
export type AuditDeviationType = z.infer<typeof auditDeviationTypeSchema>;

export const seededAuditDeviationSchema = z.object({
  key: z.string().regex(/^D-\d$/),
  type: auditDeviationTypeSchema,
  /** Control de la RCM que la desviación rompe. */
  controlId: z.string().regex(/^C-\d{1,2}$/),
  description: z.string().min(10).max(400),
});
export type SeededAuditDeviation = z.infer<typeof seededAuditDeviationSchema>;

export const generatedAuditCaseSchema = z.object({
  title: z.string().min(3).max(120),
  businessContext: z.string().min(80).max(3000),
  company: companySchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  periodStart: z.iso.date(),
  periodEnd: z.iso.date(),
  process: auditProcessSchema,
  processNarrative: z.string().min(200).max(5000),
  rcm: z.array(rcmRowSchema).min(4).max(10),
  approvalPolicy: z.object({
    /** Toda factura por encima de este monto exige orden de compra. */
    poRequiredAbove: money,
    /** Niveles de aprobación, de menor a mayor. */
    tiers: z
      .array(z.object({ upTo: money, approverRole: z.string().min(2).max(80) }))
      .min(1)
      .max(5),
    notes: z.array(z.string().min(5).max(300)).max(6),
  }),
  users: z
    .array(
      z.object({
        userId: z.string().regex(/^U-\d{2}$/),
        name: z.string().min(2).max(80),
        role: auditUserRoleSchema,
        /** Límite de aprobación (0 si no aprueba). */
        approvalLimit: moneyOrZero,
      }),
    )
    .min(5)
    .max(12),
  vendors: z
    .array(
      z.object({
        vendorId: z.string().regex(/^V-\d{3}$/),
        name: z.string().min(2).max(80),
        category: z.string().min(2).max(60),
        paymentTermsDays: z.number().int().min(0).max(120),
      }),
    )
    .min(6)
    .max(20),
  /** Dueño del control o CFO (avatar de la defensa por voz). */
  stakeholder: stakeholderSchema,
  task: z.string().min(40).max(1500),
  /** Rúbrica de los hallazgos (condición, criterio, causa, efecto, recomendación, riesgo). */
  rubric: z.array(rubricCriterionSchema).min(3).max(6),
  expectedInsights: z.array(z.string().min(10).max(300)).min(3).max(10),
  seededDeviations: z.array(seededAuditDeviationSchema).min(CASE_MIN_SEEDED).max(CASE_MAX_SEEDED),
});
export type GeneratedAuditCase = z.infer<typeof generatedAuditCaseSchema>;

// ---------------------------------------------------------------------------------------------
// Claves de respuesta (derivadas por código; cifradas; solo el reclutador y el calificador)
// ---------------------------------------------------------------------------------------------

/** Referencias de línea del Excel de contabilidad: BK-0001 (banco) y LB-0001 (libro). */
export const accountingLineRefSchema = z.string().regex(/^(BK|LB)-\d{4}$/);
/** Referencia de transacción del Excel de auditoría: FAC-0001. */
export const auditTransactionRefSchema = z.string().regex(/^FAC-\d{4}$/);

const journalLineSchema = z.object({
  account: z.string().regex(/^\d{3,8}$/),
  debit: moneyOrZero,
  credit: moneyOrZero,
});

export const accountingAnswerKeySchema = z.object({
  kind: z.literal('ACCOUNTING'),
  seed: z.number().int().nonnegative(),
  currency: z.string(),
  bankLines: z.number().int().positive(),
  bookLines: z.number().int().positive(),
  bankClosingBalance: z.number(),
  bookClosingBalance: z.number(),
  /** Saldo conciliado: banco ajustado = libros ajustados. */
  adjustedBalance: z.number(),
  reconciliationItems: z.array(
    z.object({
      errorKey: z.string(),
      kind: accountingErrorTypeSchema,
      /** Lado que se ajusta en la conciliación. */
      side: z.enum(['BANK', 'BOOK']),
      /** Línea que contiene la diferencia. */
      transactionRef: accountingLineRefSchema,
      /** Referencias que también se aceptan (p. ej. la otra mitad de un duplicado). */
      acceptedRefs: z.array(accountingLineRefSchema),
      amount: money,
    }),
  ),
  adjustingEntries: z.array(
    z.object({
      errorKey: z.string(),
      memo: z.string(),
      lines: z.array(journalLineSchema).min(2),
    }),
  ),
});
export type AccountingAnswerKey = z.infer<typeof accountingAnswerKeySchema>;

export const auditAnswerKeySchema = z.object({
  kind: z.literal('AUDIT'),
  seed: z.number().int().nonnegative(),
  currency: z.string(),
  transactionCount: z.number().int().positive(),
  deviations: z.array(
    z.object({
      deviationKey: z.string(),
      type: auditDeviationTypeSchema,
      controlId: z.string(),
      /** Transacción principal (la que debería reportarse). */
      transactionRef: auditTransactionRefSchema,
      /** Todas las transacciones involucradas; cualquiera cuenta como detección. */
      acceptedRefs: z.array(auditTransactionRefSchema),
      amount: money,
    }),
  ),
});
export type AuditAnswerKey = z.infer<typeof auditAnswerKeySchema>;

export const caseAnswerKeySchema = z.discriminatedUnion('kind', [
  accountingAnswerKeySchema,
  auditAnswerKeySchema,
]);
export type CaseAnswerKey = z.infer<typeof caseAnswerKeySchema>;

// ---------------------------------------------------------------------------------------------
// Respuestas del candidato (CASE)
// ---------------------------------------------------------------------------------------------

export const accountingReconciliationItemSchema = z
  .object({
    transactionRef: accountingLineRefSchema,
    kind: accountingErrorTypeSchema,
    amount: money,
  })
  .strict();

/** Una línea de asiento: cuenta (código del catálogo, puede llevar el nombre detrás) y Debe o Haber. */
export const adjustingEntryLineSchema = z
  .object({
    account: z.string().trim().min(3).max(120),
    debit: moneyOrZero,
    credit: moneyOrZero,
    memo: z.string().trim().max(300),
  })
  .strict()
  .refine((line) => line.debit > 0 !== line.credit > 0, {
    error: 'exactly one of debit or credit must be positive',
  });

export const accountingCaseAnswersSchema = z
  .object({
    reconciliationItems: z.array(accountingReconciliationItemSchema).min(1).max(40),
    adjustingEntries: z.array(adjustingEntryLineSchema).max(40),
    /** Nota NIIF (parte redactada; la califica la rúbrica de IA en F5). */
    note: z.string().trim().min(50).max(6000),
  })
  .strict();
export type AccountingCaseAnswers = z.infer<typeof accountingCaseAnswersSchema>;

/** Borrador: misma forma, todo opcional y sin mínimos. */
export const accountingCaseAnswersDraftSchema = z
  .object({
    reconciliationItems: z
      .array(
        z
          .object({
            transactionRef: z.string().max(20),
            kind: accountingErrorTypeSchema.optional(),
            amount: z.number().min(0).max(1_000_000_000).optional(),
          })
          .strict(),
      )
      .max(40),
    adjustingEntries: z
      .array(
        z
          .object({
            account: z.string().max(120),
            debit: z.number().min(0).max(1_000_000_000).optional(),
            credit: z.number().min(0).max(1_000_000_000).optional(),
            memo: z.string().max(300).optional(),
          })
          .strict(),
      )
      .max(40),
    note: z.string().max(6000),
  })
  .partial()
  .strict();
export type AccountingCaseAnswersDraft = z.infer<typeof accountingCaseAnswersDraftSchema>;

export const auditSampleMethodSchema = z.enum([
  'RANDOM',
  'SYSTEMATIC',
  'MONETARY_UNIT',
  'JUDGMENTAL',
  'HAPHAZARD',
]);
export const auditRiskSchema = z.enum(['HIGH', 'MEDIUM', 'LOW']);

const findingText = z.string().trim().min(10).max(1500);

export const auditFindingSchema = z
  .object({
    condition: findingText,
    criteria: findingText,
    cause: findingText,
    effect: findingText,
    recommendation: findingText,
    risk: auditRiskSchema,
  })
  .strict();

export const auditCaseAnswersSchema = z
  .object({
    sample: z
      .object({
        method: auditSampleMethodSchema,
        size: z.number().int().min(1).max(500),
        justification: z.string().trim().min(20).max(2000),
        transactionRefs: z.array(auditTransactionRefSchema).min(1).max(500),
      })
      .strict()
      .refine((s) => new Set(s.transactionRefs).size === s.transactionRefs.length, {
        error: 'transactionRefs must be unique',
      }),
    exceptions: z
      .array(
        z
          .object({
            transactionRef: auditTransactionRefSchema,
            deviationType: auditDeviationTypeSchema,
          })
          .strict(),
      )
      .max(60),
    findings: z.array(auditFindingSchema).min(1).max(10),
  })
  .strict();
export type AuditCaseAnswers = z.infer<typeof auditCaseAnswersSchema>;

export const auditCaseAnswersDraftSchema = z
  .object({
    sample: z
      .object({
        method: auditSampleMethodSchema,
        size: z.number().int().min(0).max(500),
        justification: z.string().max(2000),
        transactionRefs: z.array(z.string().max(20)).max(500),
      })
      .partial()
      .strict(),
    exceptions: z
      .array(
        z
          .object({
            transactionRef: z.string().max(20),
            deviationType: auditDeviationTypeSchema.optional(),
          })
          .strict(),
      )
      .max(60),
    findings: z
      .array(
        z
          .object({
            condition: z.string().max(1500),
            criteria: z.string().max(1500),
            cause: z.string().max(1500),
            effect: z.string().max(1500),
            recommendation: z.string().max(1500),
            risk: auditRiskSchema,
          })
          .partial()
          .strict(),
      )
      .max(10),
  })
  .partial()
  .strict();
export type AuditCaseAnswersDraft = z.infer<typeof auditCaseAnswersDraftSchema>;

/**
 * Resultado de la calificación determinista contra la clave (`scoreCaseAnswers` de la API; F5
 * la usa). La parte redactada (nota, hallazgos) se califica aparte con la rúbrica de IA.
 */
export const caseScoreSchema = z.object({
  kind: caseTemplateSchema,
  /** 0 a 100, con un decimal. */
  score: z.number().min(0).max(100),
  parts: z.array(
    z.object({
      key: z.enum(['reconciliation', 'adjustingEntries', 'exceptions', 'sample']),
      /** % del total. */
      weight: z.number().min(0).max(100),
      /** 0 a 1. */
      score: z.number().min(0).max(1),
    }),
  ),
  /** Errores o desviaciones de la clave encontrados (por referencia aceptada). */
  detected: z.number().int().nonnegative(),
  expected: z.number().int().nonnegative(),
  /** Referencias reportadas que no están en la clave. */
  falsePositives: z.array(z.string()),
  /** Ítems de la clave con su resultado (para el informe). */
  items: z.array(
    z.object({
      key: z.string(),
      found: z.boolean(),
      kindCorrect: z.boolean(),
      amountCorrect: z.boolean(),
    }),
  ),
});
export type CaseScore = z.infer<typeof caseScoreSchema>;

// ---------------------------------------------------------------------------------------------
// Evidencia (Excel de trabajo del candidato)
// ---------------------------------------------------------------------------------------------

/** Señales de método extraídas sin ejecutar nada. El contenido nunca se devuelve. */
export const caseEvidenceSignalsSchema = z.object({
  sheetCount: z.number().int().nonnegative(),
  formulaCells: z.number().int().nonnegative(),
  valueCells: z.number().int().nonnegative(),
  /** formulaCells / (formulaCells + valueCells), 0 si no hay celdas. */
  formulaRatio: z.number().min(0).max(1),
  pivotTables: z.number().int().nonnegative(),
  tables: z.number().int().nonnegative(),
  externalLinks: z.number().int().nonnegative(),
});
export type CaseEvidenceSignals = z.infer<typeof caseEvidenceSignalsSchema>;

/**
 * Prellenado desde el Excel subido: si el candidato llenó las hojas de respuestas del libro, la API
 * las devuelve con la forma del borrador (solo las tablas; los textos se escriben en la página).
 * El candidato lo revisa en el formulario antes de entregar.
 */
export const casePrefillSchema = z
  .object({
    accounting: accountingCaseAnswersDraftSchema
      .pick({ reconciliationItems: true, adjustingEntries: true })
      .optional(),
    audit: auditCaseAnswersDraftSchema.pick({ sample: true, exceptions: true }).optional(),
  })
  .strict();
export type CasePrefill = z.infer<typeof casePrefillSchema>;

/** Lo que ve el candidato de su evidencia subida. */
export const caseEvidenceViewSchema = z.object({
  uploadedAt: z.iso.datetime(),
  sizeBytes: z.number().int().positive(),
  /** Solo en la respuesta de la subida, y solo si el libro traía las hojas de respuestas llenas. */
  prefill: casePrefillSchema.optional(),
});
export type CaseEvidenceView = z.infer<typeof caseEvidenceViewSchema>;

// ---------------------------------------------------------------------------------------------
// Vistas del candidato (CASE)
// ---------------------------------------------------------------------------------------------

/** Contabilidad para el candidato: sin errores sembrados, puntos clave ni descriptores. */
export const candidateAccountingCaseSchema = generatedAccountingCaseSchema
  .omit({ seededErrors: true, expectedInsights: true, rubric: true })
  .extend({ rubric: candidateRubricSchema });
export type CandidateAccountingCase = z.infer<typeof candidateAccountingCaseSchema>;

/** Auditoría para el candidato: sin desviaciones sembradas, puntos clave ni descriptores. */
export const candidateAuditCaseSchema = generatedAuditCaseSchema
  .omit({ seededDeviations: true, expectedInsights: true, rubric: true })
  .extend({ rubric: candidateRubricSchema });
export type CandidateAuditCase = z.infer<typeof candidateAuditCaseSchema>;

export const candidateCaseSchema = z.object({
  status: z.enum(['LOCKED', 'READY', 'IN_PROGRESS', 'SUBMITTED']),
  language: z.enum(['es', 'en']),
  durationMinutes: z.number().int().positive(),
  template: caseTemplateSchema,
  /** Visibles solo desde IN_PROGRESS y según la plantilla (el otro siempre null). */
  accounting: candidateAccountingCaseSchema.nullable(),
  audit: candidateAuditCaseSchema.nullable(),
  accountingDraft: accountingCaseAnswersDraftSchema.nullable(),
  auditDraft: auditCaseAnswersDraftSchema.nullable(),
  /** true desde IN_PROGRESS: GET /v1/candidate/case/workbook da la URL firmada. */
  workbookAvailable: z.boolean(),
  evidence: caseEvidenceViewSchema.nullable(),
  savedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  deadlineAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime().nullable(),
});
export type CandidateCase = z.infer<typeof candidateCaseSchema>;

// ---------------------------------------------------------------------------------------------
// HR (DELIVERABLE)
// ---------------------------------------------------------------------------------------------

export const HR_PROFILE_COUNT = 3;
const profileRefSchema = z.string().regex(/^P-[1-3]$/);

export const hrTrapKindSchema = z.enum(['BIAS', 'LABOR_COMPLIANCE']);

export const generatedHrCaseSchema = z.object({
  title: z.string().min(3).max(120),
  businessContext: z.string().min(80).max(3000),
  /** Gerente que pide la contratación (lo interpreta el avatar en el role-play de F6). */
  stakeholder: stakeholderSchema,
  /** Solicitud del gerente, tal cual la escribió (puede traer sesgos o pedidos ilegales). */
  managerRequest: z.string().min(40).max(2000),
  roleToFill: z.object({
    title: z.string().min(3).max(120),
    team: z.string().min(2).max(80),
    reportsTo: z.string().min(2).max(80),
  }),
  candidateProfiles: z
    .array(
      z.object({
        ref: profileRefSchema,
        name: z.string().min(2).max(80),
        headline: z.string().min(3).max(160),
        summary: z.string().min(40).max(1200),
        strengths: z.array(z.string().min(3).max(200)).min(1).max(6),
        concerns: z.array(z.string().min(3).max(200)).min(1).max(6),
      }),
    )
    .length(HR_PROFILE_COUNT),
  /** Rotación, clima, tiempo de contratación... */
  metrics: z.array(metricSchema).min(2).max(10),
  constraints: z.array(z.string().min(5).max(300)).min(1).max(6),
  task: z.string().min(40).max(1500),
  rubric: z.array(rubricCriterionSchema).min(3).max(6),
  expectedInsights: z.array(z.string().min(10).max(300)).min(3).max(10),
  /** Trampas ocultas: sesgos y cumplimiento laboral que una buena respuesta detecta. */
  traps: z
    .array(
      z.object({
        kind: hrTrapKindSchema,
        description: z.string().min(10).max(400),
        /** Dónde aparece en el caso (solicitud, perfil P-n, métrica...). */
        whereInCase: z.string().min(3).max(200),
      }),
    )
    .min(2)
    .max(6),
});
export type GeneratedHrCase = z.infer<typeof generatedHrCaseSchema>;

/** Lo que ve el candidato: sin puntos clave, trampas ni descriptores de la rúbrica. */
export const candidateHrCaseSchema = generatedHrCaseSchema
  .omit({ expectedInsights: true, rubric: true, traps: true })
  .extend({ rubric: candidateRubricSchema });
export type CandidateHrCase = z.infer<typeof candidateHrCaseSchema>;

export const hrRecommendationSchema = z.enum(['ADVANCE', 'HOLD', 'REJECT']);

export const hrDeliverableSchema = z
  .object({
    jobProfile: z
      .object({
        mission: z.string().trim().min(20).max(1000),
        responsibilities: z.array(z.string().trim().min(5).max(300)).min(3).max(12),
        requirements: z.array(z.string().trim().min(3).max(300)).min(2).max(12),
        niceToHave: z.array(z.string().trim().min(3).max(300)).max(10),
      })
      .strict(),
    scorecard: z
      .array(
        z
          .object({
            competency: z.string().trim().min(3).max(80),
            observableIndicators: z.array(z.string().trim().min(5).max(300)).min(1).max(6),
            /** % del total; la suma del scorecard es 100. */
            weight: z.number().int().min(5).max(60),
            questions: z.array(z.string().trim().min(5).max(300)).min(1).max(5),
          })
          .strict(),
      )
      .min(3)
      .max(8)
      .refine((rows) => rows.reduce((sum, r) => sum + r.weight, 0) === 100, {
        error: 'scorecard weights must add up to 100',
      }),
    candidateAssessment: z
      .array(
        z
          .object({
            profileRef: profileRefSchema,
            recommendation: hrRecommendationSchema,
            rationale: z.string().trim().min(30).max(2000),
          })
          .strict(),
      )
      .length(HR_PROFILE_COUNT)
      .refine((rows) => new Set(rows.map((r) => r.profileRef)).size === HR_PROFILE_COUNT, {
        error: 'each profile must be assessed once',
      }),
    actionPlan: z
      .array(
        z
          .object({
            action: z.string().trim().min(5).max(300),
            rationale: z.string().trim().min(10).max(1000),
          })
          .strict(),
      )
      .min(1)
      .max(10),
  })
  .strict();
export type HrDeliverable = z.infer<typeof hrDeliverableSchema>;

export const hrDeliverableDraftSchema = z
  .object({
    jobProfile: z
      .object({
        mission: z.string().max(1000),
        responsibilities: z.array(z.string().max(300)).max(12),
        requirements: z.array(z.string().max(300)).max(12),
        niceToHave: z.array(z.string().max(300)).max(10),
      })
      .partial()
      .strict(),
    scorecard: z
      .array(
        z
          .object({
            competency: z.string().max(80),
            observableIndicators: z.array(z.string().max(300)).max(6),
            weight: z.number().int().min(0).max(100),
            questions: z.array(z.string().max(300)).max(5),
          })
          .partial()
          .strict(),
      )
      .max(8),
    candidateAssessment: z
      .array(
        z
          .object({
            profileRef: profileRefSchema,
            recommendation: hrRecommendationSchema,
            rationale: z.string().max(2000),
          })
          .partial()
          .strict(),
      )
      .max(HR_PROFILE_COUNT),
    actionPlan: z
      .array(
        z
          .object({ action: z.string().max(300), rationale: z.string().max(1000) })
          .partial()
          .strict(),
      )
      .max(10),
  })
  .partial()
  .strict();
export type HrDeliverableDraft = z.infer<typeof hrDeliverableDraftSchema>;

// ---------------------------------------------------------------------------------------------
// Entregable del candidato (PRODUCT de F4.5 + HR de F4.5b)
// ---------------------------------------------------------------------------------------------

export const candidateDeliverableSchema = z.object({
  status: z.enum(['LOCKED', 'READY', 'IN_PROGRESS', 'SUBMITTED']),
  language: z.enum(['es', 'en']),
  durationMinutes: z.number().int().positive(),
  /** F4.5b: plantilla del entregable (decide qué par case/draft viene lleno). */
  template: deliverableTemplateSchema,
  /** PRODUCT: visible solo desde IN_PROGRESS (como las HUs de F4). null en HR. */
  case: candidateProductCaseSchema.nullable(),
  draft: productDeliverableDraftSchema.nullable(),
  /** HR (F4.5b): visible solo desde IN_PROGRESS. null en PRODUCT. */
  hrCase: candidateHrCaseSchema.nullable(),
  hrDraft: hrDeliverableDraftSchema.nullable(),
  savedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  deadlineAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime().nullable(),
});
export type CandidateDeliverable = z.infer<typeof candidateDeliverableSchema>;

// ---------------------------------------------------------------------------------------------
// Vista del reclutador
// ---------------------------------------------------------------------------------------------

export const accountingCaseViewSchema = z.object({
  case: generatedAccountingCaseSchema,
  /** Clave derivada (null si no se pudo descifrar, p. ej. sin HIDDEN_TESTS_KEY). */
  key: accountingAnswerKeySchema.nullable(),
  /** true si el Excel está en R2 (GET .../challenge/workbook). */
  workbookAvailable: z.boolean(),
});

export const auditCaseViewSchema = z.object({
  case: generatedAuditCaseSchema,
  key: auditAnswerKeySchema.nullable(),
  workbookAvailable: z.boolean(),
});

/**
 * Detalle del reto para el reclutador: el de F4 más la vista propia de cada plantilla.
 * `qa` solo para QA, `product` solo para PRODUCT, `accounting`, `audit` y `hr` (F4.5b) solo para su
 * plantilla; null en el resto.
 */
export const challengeDetailWithRolesSchema = challengeDetailSchema.extend({
  qa: qaChallengeViewSchema.nullable(),
  product: productCaseViewSchema.nullable(),
  accounting: accountingCaseViewSchema.nullable(),
  audit: auditCaseViewSchema.nullable(),
  hr: generatedHrCaseSchema.nullable(),
});
export type ChallengeDetailWithRoles = z.infer<typeof challengeDetailWithRolesSchema>;
