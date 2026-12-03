import {
  DEFAULT_ROUND_WEIGHTS,
  jobInputSchema,
  type JobDraft,
  type JobInput,
  type Locale,
  type Persona,
  type RoundWeights,
} from '@hiremind/shared';
import { validateForm } from '../forms/field-errors';

/** Estado editable del asistente de vacante (todo lo que pide jobInputSchema, en crudo). */
export interface JobForm {
  readonly title: string;
  readonly description: string;
  readonly level: JobInput['level'];
  /** Texto libre "React, Node, Postgres": se convierte en lista al validar. */
  readonly stackText: string;
  readonly language: Locale;
  readonly template: JobInput['template'];
  readonly challengeMinutes: number;
  readonly aiAllowed: boolean;
  readonly weights: RoundWeights;
  readonly behavioralPersonaId: string;
  readonly defensePersonaId: string;
}

export function emptyJobForm(language: Locale): JobForm {
  return {
    title: '',
    description: '',
    level: 'MID',
    stackText: '',
    language,
    template: 'API',
    challengeMinutes: 60,
    aiAllowed: false,
    weights: DEFAULT_ROUND_WEIGHTS,
    behavioralPersonaId: '',
    defensePersonaId: '',
  };
}

/** "react, Node ,react,\nPostgres" -> ["react", "Node", "Postgres"] (sin vacíos ni duplicados). */
export function parseStack(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const item = raw.trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Vuelca el borrador de la IA en el formulario sin tocar lo que no propone (pesos, personas). */
export function applyDraft(form: JobForm, draft: JobDraft): JobForm {
  return {
    ...form,
    title: draft.title,
    description: draft.description,
    level: draft.level,
    stackText: draft.stack.join(', '),
    template: draft.template,
  };
}

/** Personas que encajan con el rol y el idioma de la vacante. */
export function personasFor(personas: readonly Persona[], role: Persona['role'], language: Locale) {
  return personas.filter((p) => p.role === role && p.language === language);
}

/** Al cambiar de idioma se sueltan las personas que ya no encajan. */
export function keepMatchingPersonas(form: JobForm, personas: readonly Persona[]): JobForm {
  const fits = (id: string, role: Persona['role']) =>
    personas.some((p) => p.id === id && p.role === role && p.language === form.language);
  return {
    ...form,
    behavioralPersonaId: fits(form.behavioralPersonaId, 'BEHAVIORAL')
      ? form.behavioralPersonaId
      : '',
    defensePersonaId: fits(form.defensePersonaId, 'DEFENSE') ? form.defensePersonaId : '',
  };
}

/** Pasos del asistente y los campos del contrato que valida cada uno. */
export const STEP_FIELDS = [
  ['title', 'description', 'level', 'stack', 'language'],
  ['weights'],
  ['template', 'challengeMinutes', 'aiAllowed'],
  ['behavioralPersonaId', 'defensePersonaId'],
] as const;

export type JobField = (typeof STEP_FIELDS)[number][number];

/** Valores en la forma del contrato (stack ya como lista). */
export function toJobValues(form: JobForm): Record<JobField, unknown> {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    level: form.level,
    stack: parseStack(form.stackText),
    language: form.language,
    weights: form.weights,
    template: form.template,
    challengeMinutes: form.challengeMinutes,
    aiAllowed: form.aiAllowed,
    behavioralPersonaId: form.behavioralPersonaId,
    defensePersonaId: form.defensePersonaId,
  };
}

/** Esquema del paso: solo sus campos, con las mismas reglas que la API. */
export function stepSchema(step: number) {
  const fields = STEP_FIELDS[step] ?? [];
  const mask = Object.fromEntries(fields.map((f) => [f, true])) as Partial<Record<JobField, true>>;
  return jobInputSchema.pick(mask);
}

/**
 * Valida un paso. El esquema es estricto (strictObject), así que se le pasan SOLO los campos del
 * paso: con el resto, cualquier clave de otro paso contaría como desconocida.
 */
export function validateJobStep(form: JobForm, step: number) {
  const fields: readonly JobField[] = STEP_FIELDS[step] ?? [];
  const all = toJobValues(form);
  const values = Object.fromEntries(fields.map((f) => [f, all[f]])) as Record<JobField, unknown>;
  return validateForm(stepSchema(step), values);
}

/** Cuerpo final del POST /jobs, validado con el contrato. */
export function buildJobInput(form: JobForm, status: 'DRAFT' | 'OPEN') {
  return jobInputSchema.safeParse({ ...toJobValues(form), status });
}
