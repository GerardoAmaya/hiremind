import {
  HR_PROFILE_COUNT,
  hrDeliverableDraftSchema,
  hrDeliverableSchema,
  hrRecommendationSchema,
  type HrDeliverable,
  type HrDeliverableDraft,
} from '@hiremind/shared';
import { createBackupStore, issuesToErrors } from './backup';
import { localId, type DeliverableErrors } from './deliverable';

export const HR_RECOMMENDATIONS = hrRecommendationSchema.options;
export type HrRecommendation = (typeof HR_RECOMMENDATIONS)[number];
export const HR_PROFILE_REFS = ['P-1', 'P-2', 'P-3'] as const;
export type HrProfileRef = (typeof HR_PROFILE_REFS)[number];

export const HR_LIMITS = {
  scorecardMin: 3,
  scorecardMax: 8,
  weightTotal: 100,
  actionsMax: 10,
} as const;

/** Competencia del scorecard. Indicadores y preguntas: uno por línea. */
export interface ScorecardRow {
  readonly id: string;
  readonly competency: string;
  readonly indicators: string;
  readonly weight: string;
  readonly questions: string;
}

export interface AssessmentRow {
  readonly profileRef: HrProfileRef;
  readonly recommendation: HrRecommendation | '';
  readonly rationale: string;
}

export interface ActionRow {
  readonly id: string;
  readonly action: string;
  readonly rationale: string;
}

/** Estado del editor de RR. HH. Las listas del perfil se editan una por línea, como en PRODUCT. */
export interface HrEditorState {
  readonly mission: string;
  readonly responsibilities: string;
  readonly requirements: string;
  readonly niceToHave: string;
  readonly scorecard: readonly ScorecardRow[];
  readonly assessment: readonly AssessmentRow[];
  readonly actionPlan: readonly ActionRow[];
}

export const emptyScorecardRow = (): ScorecardRow => ({
  id: localId('sc'),
  competency: '',
  indicators: '',
  weight: '',
  questions: '',
});

export const emptyAction = (): ActionRow => ({ id: localId('ap'), action: '', rationale: '' });

const lines = (text: string, max: number, maxLen = 300): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim().slice(0, maxLen))
    .filter((line) => line !== '')
    .slice(0, max);

/** Peso escrito -> entero (o undefined si no es un entero 0..100). */
export function parseWeight(raw: string): number | undefined {
  if (!/^\d{1,3}$/.test(raw.trim())) return undefined;
  const n = Number(raw.trim());
  return n <= 100 ? n : undefined;
}

export function weightTotal(rows: readonly ScorecardRow[]): number {
  return rows.reduce((sum, row) => sum + (parseWeight(row.weight) ?? 0), 0);
}

export function hrFromDraft(draft: HrDeliverableDraft | null | undefined): HrEditorState {
  const scorecard = (draft?.scorecard ?? []).map<ScorecardRow>((row) => ({
    id: localId('sc'),
    competency: row.competency ?? '',
    indicators: (row.observableIndicators ?? []).join('\n'),
    weight: row.weight === undefined ? '' : String(row.weight),
    questions: (row.questions ?? []).join('\n'),
  }));
  const actions = (draft?.actionPlan ?? []).map<ActionRow>((row) => ({
    id: localId('ap'),
    action: row.action ?? '',
    rationale: row.rationale ?? '',
  }));
  const byRef = new Map((draft?.candidateAssessment ?? []).map((a) => [a.profileRef, a]));
  return {
    mission: draft?.jobProfile?.mission ?? '',
    responsibilities: (draft?.jobProfile?.responsibilities ?? []).join('\n'),
    requirements: (draft?.jobProfile?.requirements ?? []).join('\n'),
    niceToHave: (draft?.jobProfile?.niceToHave ?? []).join('\n'),
    scorecard:
      scorecard.length > 0
        ? scorecard
        : Array.from({ length: HR_LIMITS.scorecardMin }, emptyScorecardRow),
    // Siempre una fila por perfil, en orden P-1..P-3.
    assessment: HR_PROFILE_REFS.map((profileRef) => {
      const saved = byRef.get(profileRef);
      return {
        profileRef,
        recommendation: saved?.recommendation ?? '',
        rationale: saved?.rationale ?? '',
      };
    }),
    actionPlan: actions.length > 0 ? actions : [emptyAction()],
  };
}

const isBlankScore = (row: ScorecardRow) =>
  row.competency.trim() === '' &&
  row.indicators.trim() === '' &&
  row.weight.trim() === '' &&
  row.questions.trim() === '';
const isBlankAction = (row: ActionRow) => row.action.trim() === '' && row.rationale.trim() === '';

export function hrToDraft(state: HrEditorState): HrDeliverableDraft {
  return {
    jobProfile: {
      mission: state.mission.slice(0, 1000),
      responsibilities: lines(state.responsibilities, 12),
      requirements: lines(state.requirements, 12),
      niceToHave: lines(state.niceToHave, 10),
    },
    scorecard: state.scorecard
      .filter((row) => !isBlankScore(row))
      .slice(0, HR_LIMITS.scorecardMax)
      .map((row) => {
        const weight = parseWeight(row.weight);
        return {
          competency: row.competency.trim().slice(0, 80),
          observableIndicators: lines(row.indicators, 6),
          ...(weight !== undefined ? { weight } : {}),
          questions: lines(row.questions, 5),
        };
      }),
    candidateAssessment: state.assessment.slice(0, HR_PROFILE_COUNT).map((row) => ({
      profileRef: row.profileRef,
      ...(row.recommendation ? { recommendation: row.recommendation } : {}),
      rationale: row.rationale.slice(0, 2000),
    })),
    actionPlan: state.actionPlan
      .filter((row) => !isBlankAction(row))
      .slice(0, HR_LIMITS.actionsMax)
      .map((row) => ({
        action: row.action.trim().slice(0, 300),
        rationale: row.rationale.slice(0, 1000),
      })),
  };
}

const ROW_LINE_FIELDS: Record<string, string> = {
  observableIndicators: 'indicators',
  questions: 'questions',
};

function visibleIndexes<T>(rows: readonly T[], blank: (row: T) => boolean): number[] {
  return rows.flatMap((row, index) => (blank(row) ? [] : [index]));
}

/**
 * Validación de entrega contra hrDeliverableSchema. Claves de error con los índices de la pantalla:
 * `mission`, `responsibilities`, `scorecard` (la suma), `scorecard.2.weight`, `assessment.0.rationale`,
 * `actionPlan.1.action`...
 */
export function validateHr(
  state: HrEditorState,
): { ok: true; data: HrDeliverable } | { ok: false; errors: DeliverableErrors } {
  const draft = hrToDraft(state);
  const scoreRows = visibleIndexes(state.scorecard, isBlankScore);
  const actionRows = visibleIndexes(state.actionPlan, isBlankAction);
  const errors: DeliverableErrors = {};
  scoreRows.forEach((tableIndex) => {
    const row = state.scorecard[tableIndex] as ScorecardRow;
    if (row.weight.trim() !== '' && parseWeight(row.weight) === undefined) {
      errors[`scorecard.${tableIndex}.weight`] = { kind: 'number' };
    }
  });
  const result = hrDeliverableSchema.safeParse(draft);
  if (!result.success) {
    const mapped = issuesToErrors(result.error.issues, (path) => {
      const [head, a, b] = path;
      // Las listas del perfil (una por línea) se reportan como un solo campo.
      if (head === 'jobProfile') return String(a ?? 'mission');
      if (head === 'scorecard') {
        if (a === undefined) return 'scorecard';
        const tableIndex = scoreRows[Number(a)] ?? Number(a);
        const field = String(b ?? 'competency');
        return `scorecard.${tableIndex}.${ROW_LINE_FIELDS[field] ?? field}`;
      }
      if (head === 'candidateAssessment') {
        return a === undefined
          ? 'assessment'
          : `assessment.${String(a)}.${String(b ?? 'rationale')}`;
      }
      if (head === 'actionPlan') {
        if (a === undefined) return 'actionPlan';
        const tableIndex = actionRows[Number(a)] ?? Number(a);
        return `actionPlan.${tableIndex}.${String(b ?? 'action')}`;
      }
      return String(head ?? '');
    });
    for (const [key, issue] of Object.entries(mapped)) {
      if (errors[key]) continue;
      // El refine de la suma de pesos se reporta en el scorecard con el total actual.
      errors[key] =
        key === 'scorecard' && issue.kind === 'invalid'
          ? { kind: 'weightsSum', total: weightTotal(state.scorecard) }
          : issue;
    }
  }
  if (Object.keys(errors).length > 0 || !result.success) return { ok: false, errors };
  return { ok: true, data: result.data };
}

export const hrBackup = createBackupStore('deliverable-hr', hrDeliverableDraftSchema);

// ---------- Operaciones del scorecard (el orden se conserva, se puede reordenar) ----------

export function moveRow<T>(rows: readonly T[], from: number, delta: -1 | 1): T[] {
  const to = from + delta;
  if (to < 0 || to >= rows.length) return [...rows];
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}
