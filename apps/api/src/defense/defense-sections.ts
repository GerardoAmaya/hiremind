import type { DefenseBankSection } from '@hiremind/ai';
import {
  accountingCaseAnswersDraftSchema,
  auditCaseAnswersDraftSchema,
  DEFENSE_EVIDENCE_MAX_ITEMS,
  hrDeliverableDraftSchema,
  productDeliverableDraftSchema,
  type ChallengeTemplateKey,
} from '@hiremind/shared';

/** Tope de texto por sección (lo que ve la IA y el editor). */
const SECTION_MAX_CHARS = 4_000;

/**
 * Parte la entrega del candidato (DELIVERABLE o respuestas CASE) en secciones con una `ref`
 * estable (`story-1`, `mvp`, `finding-2`...). Son las anclas que la IA puede citar en modo
 * evidence y lo que el candidato ve al resaltar. Solo texto del candidato: los títulos van aparte
 * (`label`) para que nunca cuenten como cita. Acepta el borrador (entrega automática al vencer).
 */
export function submissionSections(
  template: ChallengeTemplateKey,
  content: unknown,
): DefenseBankSection[] {
  const out: DefenseBankSection[] = [];
  const push = (ref: string, label: string, lines: readonly (string | undefined)[]) => {
    const text = lines
      .map((l) => (l ?? '').trim())
      .filter((l) => l.length > 0)
      .join('\n')
      .slice(0, SECTION_MAX_CHARS);
    if (text.length > 0 && out.length < DEFENSE_EVIDENCE_MAX_ITEMS) out.push({ ref, label, text });
  };

  switch (template) {
    case 'PRODUCT': {
      const parsed = productDeliverableDraftSchema.safeParse(content);
      if (!parsed.success) return [];
      const d = parsed.data;
      (d.stories ?? []).forEach((story, i) => {
        push(`story-${String(i + 1)}`, `Story ${String(i + 1)}`, [
          story.title,
          story.narrative,
          ...story.criteria.map((c) => `Given ${c.given} When ${c.when} Then ${c.then}`),
        ]);
      });
      push('mvp', 'MVP', [d.mvp]);
      push('prioritization', 'Prioritization rationale', [d.prioritizationRationale]);
      push('out-of-scope', 'Out of scope', d.outOfScope ?? []);
      push('risks', 'Risks', d.risks ?? []);
      push(
        'stakeholder-questions',
        'Questions for the stakeholder',
        d.questionsForStakeholder ?? [],
      );
      return out;
    }
    case 'HR': {
      const parsed = hrDeliverableDraftSchema.safeParse(content);
      if (!parsed.success) return [];
      const d = parsed.data;
      const profile = d.jobProfile;
      if (profile !== undefined) {
        push('mission', 'Mission', [profile.mission]);
        push('responsibilities', 'Responsibilities', profile.responsibilities ?? []);
        push('requirements', 'Requirements', profile.requirements ?? []);
        push('nice-to-have', 'Nice to have', profile.niceToHave ?? []);
      }
      (d.scorecard ?? []).forEach((row, i) => {
        push(`scorecard-${String(i + 1)}`, `Scorecard ${String(i + 1)}`, [
          row.competency,
          ...(row.observableIndicators ?? []),
          ...(row.questions ?? []),
        ]);
      });
      (d.candidateAssessment ?? []).forEach((a, i) => {
        push(`assessment-${String(i + 1)}`, `Assessment ${String(i + 1)}`, [
          a.recommendation,
          a.rationale,
        ]);
      });
      (d.actionPlan ?? []).forEach((a, i) => {
        push(`action-${String(i + 1)}`, `Action ${String(i + 1)}`, [a.action, a.rationale]);
      });
      return out;
    }
    case 'ACCOUNTING': {
      const parsed = accountingCaseAnswersDraftSchema.safeParse(content);
      if (!parsed.success) return [];
      const d = parsed.data;
      push(
        'reconciliation',
        'Reconciliation items',
        (d.reconciliationItems ?? []).map((r) =>
          [r.transactionRef, r.kind, r.amount === undefined ? undefined : String(r.amount)]
            .filter((x) => x !== undefined)
            .join(' '),
        ),
      );
      push(
        'adjusting-entries',
        'Adjusting entries',
        (d.adjustingEntries ?? []).map((e) =>
          [
            e.account,
            e.debit === undefined ? undefined : `debit ${String(e.debit)}`,
            e.credit === undefined ? undefined : `credit ${String(e.credit)}`,
            e.memo,
          ]
            .filter((x) => x !== undefined)
            .join(' '),
        ),
      );
      push('ifrs-note', 'IFRS note', [d.note]);
      return out;
    }
    case 'AUDIT': {
      const parsed = auditCaseAnswersDraftSchema.safeParse(content);
      if (!parsed.success) return [];
      const d = parsed.data;
      push('sample', 'Sample', [
        d.sample?.method,
        d.sample?.size === undefined ? undefined : `size ${String(d.sample.size)}`,
        d.sample?.justification,
      ]);
      push(
        'exceptions',
        'Exceptions',
        (d.exceptions ?? []).map((e) => `${e.transactionRef} ${e.deviationType ?? ''}`),
      );
      (d.findings ?? []).forEach((f, i) => {
        push(`finding-${String(i + 1)}`, `Finding ${String(i + 1)}`, [
          f.condition,
          f.criteria,
          f.cause,
          f.effect,
          f.recommendation,
          f.risk,
        ]);
      });
      return out;
    }
    default:
      return [];
  }
}
