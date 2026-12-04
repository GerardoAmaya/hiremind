import {
  candidateAccountingCaseSchema,
  candidateAuditCaseSchema,
  candidateHrCaseSchema,
  type CandidateAccountingCase,
  type CandidateAuditCase,
  type CandidateHrCase,
  type GeneratedAccountingCase,
  type GeneratedAuditCase,
  type GeneratedHrCase,
  type Language,
} from '@hiremind/shared';
import { detectLanguage } from '../product-case.js';

/** Rúbrica reducida para el candidato: títulos y pesos, nunca descriptores. */
const publicRubric = (rubric: readonly { key: string; title: string; weight: number }[]) =>
  rubric.map((r) => ({ key: r.key, title: r.title, weight: r.weight }));

/**
 * Vistas del candidato con lista blanca explícita: un campo nuevo del caso (errores sembrados,
 * puntos clave, trampas) nunca se filtra por accidente.
 */
export function candidateAccountingCase(c: GeneratedAccountingCase): CandidateAccountingCase {
  return candidateAccountingCaseSchema.parse({
    title: c.title,
    businessContext: c.businessContext,
    company: c.company,
    periodMonth: c.periodMonth,
    currency: c.currency,
    bank: c.bank,
    chartOfAccounts: c.chartOfAccounts,
    openingBalances: c.openingBalances,
    customers: c.customers,
    suppliers: c.suppliers,
    stakeholder: c.stakeholder,
    task: c.task,
    rubric: publicRubric(c.rubric),
  });
}

export function candidateAuditCase(c: GeneratedAuditCase): CandidateAuditCase {
  return candidateAuditCaseSchema.parse({
    title: c.title,
    businessContext: c.businessContext,
    company: c.company,
    currency: c.currency,
    periodStart: c.periodStart,
    periodEnd: c.periodEnd,
    process: c.process,
    processNarrative: c.processNarrative,
    rcm: c.rcm,
    approvalPolicy: c.approvalPolicy,
    users: c.users,
    vendors: c.vendors,
    stakeholder: c.stakeholder,
    task: c.task,
    rubric: publicRubric(c.rubric),
  });
}

export function candidateHrCase(c: GeneratedHrCase): CandidateHrCase {
  return candidateHrCaseSchema.parse({
    title: c.title,
    businessContext: c.businessContext,
    stakeholder: c.stakeholder,
    managerRequest: c.managerRequest,
    roleToFill: c.roleToFill,
    candidateProfiles: c.candidateProfiles,
    metrics: c.metrics,
    constraints: c.constraints,
    task: c.task,
    rubric: publicRubric(c.rubric),
  });
}

/**
 * Verificaciones semánticas del caso de RRHH (después de Zod): rúbrica que suma 100 con claves
 * R-1..R-n, perfiles P-1..P-3 en orden, al menos una trampa de sesgo y una de cumplimiento laboral
 * e idioma de la vacante.
 */
export function validateGeneratedHrCase(c: GeneratedHrCase, language: Language | null): string[] {
  const errors: string[] = [];
  const weights = c.rubric.reduce((sum, r) => sum + r.weight, 0);
  if (weights !== 100) errors.push(`rubric weights must add up to 100 (got ${String(weights)})`);
  c.rubric.forEach((r, i) => {
    if (r.key !== `R-${String(i + 1)}`)
      errors.push(`rubric criterion ${String(i + 1)} must be R-${String(i + 1)}`);
  });
  c.candidateProfiles.forEach((p, i) => {
    if (p.ref !== `P-${String(i + 1)}`)
      errors.push(`candidate profile ${String(i + 1)} must be P-${String(i + 1)}`);
  });
  for (const kind of ['BIAS', 'LABOR_COMPLIANCE'] as const) {
    if (!c.traps.some((t) => t.kind === kind)) errors.push(`include at least one ${kind} trap`);
  }
  if (language !== null) {
    const expectedName = language === 'es' ? 'Spanish' : 'English';
    for (const [label, text] of [
      ['business context', c.businessContext],
      ['manager request', c.managerRequest],
      ['task', c.task],
      ['candidate profiles', c.candidateProfiles.map((p) => p.summary).join(' ')],
    ] as const) {
      const detected = detectLanguage(text);
      if (detected !== null && detected !== language)
        errors.push(`the ${label} must be written in ${expectedName}`);
    }
  }
  return errors;
}
