import {
  productDeliverableDraftSchema,
  productDeliverableSchema,
  type ProductDeliverable,
  type ProductDeliverableDraft,
} from '@hiremind/shared';

/** Autoguardado: PUT del borrador tras este tiempo sin cambios. */
export const AUTOSAVE_DEBOUNCE_MS = 1_500;
/** Tras un error de red, reintento automático aunque no haya cambios nuevos. */
export const AUTOSAVE_RETRY_MS = 8_000;

export const ESTIMATES = ['XS', 'S', 'M', 'L', 'XL'] as const;
export type Estimate = (typeof ESTIMATES)[number];

export const STORY_LIMITS = { min: 3, max: 15, criteriaMax: 8 } as const;

export interface EditorCriterion {
  /** Id local estable para las claves de React (no viaja a la API). */
  readonly id: string;
  readonly given: string;
  readonly when: string;
  readonly then: string;
}

export interface EditorStory {
  readonly id: string;
  readonly title: string;
  readonly narrative: string;
  readonly criteria: readonly EditorCriterion[];
  readonly backlogRefs: readonly string[];
  readonly estimate: Estimate | null;
}

/**
 * Estado del editor. Las listas de texto libre (fuera de alcance, riesgos, preguntas) se editan
 * como un ítem por línea: es lo más rápido con teclado y se convierte a lista al guardar.
 */
export interface EditorState {
  readonly stories: readonly EditorStory[];
  readonly mvp: string;
  readonly prioritizationRationale: string;
  readonly outOfScope: string;
  readonly risks: string;
  readonly questionsForStakeholder: string;
}

let seq = 0;
/** Id local: no hace falta que sea aleatorio, solo único en la sesión. */
export function localId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function emptyCriterion(): EditorCriterion {
  return { id: localId('c'), given: '', when: '', then: '' };
}

export function emptyStory(): EditorStory {
  return {
    id: localId('s'),
    title: '',
    narrative: '',
    criteria: [emptyCriterion()],
    backlogRefs: [],
    estimate: null,
  };
}

export function emptyEditor(): EditorState {
  return {
    stories: [emptyStory()],
    mvp: '',
    prioritizationRationale: '',
    outOfScope: '',
    risks: '',
    questionsForStakeholder: '',
  };
}

const LINE_MAX = 300;
const LIST_MAX = { outOfScope: 15, risks: 10, questionsForStakeholder: 10 } as const;

/** Una línea por ítem; se recorta a los máximos del contrato para que el borrador siempre se acepte. */
const lines = (text: string, max: number): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim().slice(0, LINE_MAX))
    .filter((line) => line !== '')
    .slice(0, max);

/** Borrador del servidor (o de la copia local) -> estado del editor. */
export function fromDraft(draft: ProductDeliverableDraft | null | undefined): EditorState {
  if (!draft) return emptyEditor();
  const stories = (draft.stories ?? []).map<EditorStory>((story) => ({
    id: localId('s'),
    title: story.title,
    narrative: story.narrative,
    criteria:
      story.criteria.length > 0
        ? story.criteria.map((c) => ({ id: localId('c'), ...c }))
        : [emptyCriterion()],
    backlogRefs: story.backlogRefs,
    estimate: story.estimate ?? null,
  }));
  return {
    stories: stories.length > 0 ? stories : [emptyStory()],
    mvp: draft.mvp ?? '',
    prioritizationRationale: draft.prioritizationRationale ?? '',
    outOfScope: (draft.outOfScope ?? []).join('\n'),
    risks: (draft.risks ?? []).join('\n'),
    questionsForStakeholder: (draft.questionsForStakeholder ?? []).join('\n'),
  };
}

/** Estado del editor -> cuerpo del PUT /draft (sin ids locales ni líneas vacías). */
export function toDraft(state: EditorState): ProductDeliverableDraft {
  return {
    stories: state.stories.map((story) => ({
      title: story.title,
      narrative: story.narrative,
      criteria: story.criteria.map(({ given, when, then }) => ({ given, when, then })),
      backlogRefs: [...story.backlogRefs],
      ...(story.estimate ? { estimate: story.estimate } : {}),
    })),
    mvp: state.mvp,
    prioritizationRationale: state.prioritizationRationale,
    outOfScope: lines(state.outOfScope, LIST_MAX.outOfScope),
    risks: lines(state.risks, LIST_MAX.risks),
    questionsForStakeholder: lines(state.questionsForStakeholder, LIST_MAX.questionsForStakeholder),
  };
}

/** El borrador cumple el esquema de la API (tamaños máximos)? */
export function isValidDraft(draft: ProductDeliverableDraft): boolean {
  return productDeliverableDraftSchema.safeParse(draft).success;
}

// ---------- Operaciones sobre historias (la prioridad es el orden) ----------

export function addStory(state: EditorState): EditorState {
  if (state.stories.length >= STORY_LIMITS.max) return state;
  return { ...state, stories: [...state.stories, emptyStory()] };
}

export function removeStory(state: EditorState, index: number): EditorState {
  return { ...state, stories: state.stories.filter((_, i) => i !== index) };
}

/** Mueve la historia `from` a la posición `to` (arrastre) acotando a los extremos. */
export function moveStoryTo(state: EditorState, from: number, to: number): EditorState {
  const target = Math.max(0, Math.min(state.stories.length - 1, to));
  if (from === target || from < 0 || from >= state.stories.length) return state;
  const stories = [...state.stories];
  const [moved] = stories.splice(from, 1);
  if (!moved) return state;
  stories.splice(target, 0, moved);
  return { ...state, stories };
}

export function moveStory(state: EditorState, index: number, delta: -1 | 1): EditorState {
  return moveStoryTo(state, index, index + delta);
}

export function updateStory(
  state: EditorState,
  index: number,
  patch: Partial<Omit<EditorStory, 'id'>>,
): EditorState {
  return {
    ...state,
    stories: state.stories.map((story, i) => (i === index ? { ...story, ...patch } : story)),
  };
}

// ---------- Validación de entrega ----------

/** Error de un campo del entregable, independiente del idioma. */
export type DeliverableIssue =
  | { kind: 'required' }
  | { kind: 'tooShort'; min: number }
  | { kind: 'tooLong'; max: number }
  | { kind: 'tooFewStories'; min: number }
  | { kind: 'tooMany'; max: number }
  | { kind: 'invalid' }
  // F4.5b (RR. HH. y CASE de finanzas)
  | { kind: 'tooFew'; min: number }
  | { kind: 'minValue'; min: number }
  | { kind: 'maxValue'; max: number }
  | { kind: 'format' }
  | { kind: 'number' }
  | { kind: 'oneSide' }
  | { kind: 'unbalanced' }
  | { kind: 'weightsSum'; total: number }
  | { kind: 'duplicate' };

/**
 * Clave de campo: `mvp`, `stories`, `stories.2.title`, `stories.0.criteria.1.then`... Las listas de
 * una línea por ítem se reportan como un solo campo (`risks`).
 */
export type DeliverableErrors = Record<string, DeliverableIssue>;

const LINE_LISTS = new Set(['outOfScope', 'risks', 'questionsForStakeholder']);

function fieldKey(path: readonly PropertyKey[]): string {
  const head = String(path[0] ?? '');
  if (LINE_LISTS.has(head)) return head;
  return path.map(String).join('.');
}

export function validateDeliverable(
  state: EditorState,
): { ok: true; data: ProductDeliverable } | { ok: false; errors: DeliverableErrors } {
  const draft = toDraft(state);
  const result = productDeliverableSchema.safeParse(draft);
  if (result.success) return { ok: true, data: result.data };
  const errors: DeliverableErrors = {};
  for (const issue of result.error.issues) {
    const key = fieldKey(issue.path);
    if (errors[key]) continue;
    const isStoriesList = key === 'stories';
    let reason: DeliverableIssue;
    if (issue.code === 'too_small') {
      const min = Number(issue.minimum);
      reason = isStoriesList
        ? { kind: 'tooFewStories', min }
        : issue.origin === 'array'
          ? { kind: 'required' }
          : min <= 1
            ? { kind: 'required' }
            : { kind: 'tooShort', min };
    } else if (issue.code === 'too_big') {
      reason =
        issue.origin === 'array'
          ? { kind: 'tooMany', max: Number(issue.maximum) }
          : { kind: 'tooLong', max: Number(issue.maximum) };
    } else {
      reason = { kind: 'invalid' };
    }
    errors[key] = reason;
  }
  return { ok: false, errors };
}

// ---------- Copia local (respaldo si se cae la red o se cierra la pestaña) ----------

export interface LocalBackup {
  /** Momento de la última edición local (ISO). */
  readonly editedAt: string;
  readonly draft: ProductDeliverableDraft;
}

export function backupKey(scope: string): string {
  return `hm:deliverable:${scope}`;
}

export function readBackup(storage: Storage | null, scope: string): LocalBackup | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(backupKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { editedAt, draft } = parsed as { editedAt?: unknown; draft?: unknown };
    if (typeof editedAt !== 'string' || Number.isNaN(Date.parse(editedAt))) return null;
    // La copia local también se valida: localStorage es entrada no confiable.
    const valid = productDeliverableDraftSchema.safeParse(draft);
    return valid.success ? { editedAt, draft: valid.data } : null;
  } catch {
    return null;
  }
}

export function writeBackup(storage: Storage | null, scope: string, backup: LocalBackup): void {
  if (!storage) return;
  try {
    storage.setItem(backupKey(scope), JSON.stringify(backup));
  } catch {
    // Cuota llena o modo privado: el servidor sigue siendo la fuente de verdad.
  }
}

export function clearBackup(storage: Storage | null, scope: string): void {
  if (!storage) return;
  try {
    storage.removeItem(backupKey(scope));
  } catch {
    // Sin acceso a localStorage: nada que limpiar.
  }
}

/** Se restaura la copia local solo si es más nueva que el borrador del servidor. */
export function shouldRestore(backup: LocalBackup | null, serverSavedAt: string | null): boolean {
  if (!backup) return false;
  if (!serverSavedAt) return true;
  return Date.parse(backup.editedAt) > Date.parse(serverSavedAt);
}

export function safeStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
