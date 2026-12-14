import {
  DEFAULT_EVALUATION_MODE,
  DEFAULT_ROUND_WEIGHTS,
  DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
  DEFAULT_TECHNICAL_QUESTIONS,
  isTemplateAllowed,
  jobInputSchema,
  jobPatchSchema,
  STACK_ITEM_MAX_LENGTH,
  STACK_MAX_ITEMS,
  SUPPORTED_JOB_CATEGORIES,
  TEMPLATES_BY_CATEGORY,
  type EvaluationMode,
  type JobCategory,
  type JobDraft,
  type JobInput,
  type Locale,
  type Persona,
  type RoundWeights,
  type TechnicalInterviewWeights,
} from '@hiremind/shared';
import { validateForm, type FieldErrors } from '../forms/field-errors';
import {
  firstShortProblem,
  shortTextsFromRows,
  type ShortQuestionRow,
} from './behavioral-questions';
import { questionListProblem, questionsFromRows, type QuestionRow } from './technical-questions';
import { emptyPostingForm, postingValues, type PostingForm } from './posting-form';

/** Estado editable del asistente de vacante (todo lo que pide jobInputSchema, en crudo). */
export interface JobForm {
  readonly title: string;
  readonly description: string;
  readonly level: JobInput['level'];
  /** Texto libre "React, Node, Postgres": se convierte en lista al validar. */
  readonly stackText: string;
  readonly language: Locale;
  /** Categoría de puesto (F4.5): decide qué plantillas de reto se pueden elegir. */
  readonly category: JobCategory;
  readonly template: JobInput['template'];
  readonly challengeMinutes: number;
  readonly aiAllowed: boolean;
  readonly weights: RoundWeights;
  /** Preguntas técnicas cortas al final de la ronda conductual (0 a 3). */
  readonly technicalQuestions: number;
  /** Preguntas cortas escritas por el reclutador para esa ronda (0 a 3, opcional), en crudo. */
  readonly behavioralTechnicalQuestions: readonly ShortQuestionRow[];
  /** CHALLENGE (reto, calificación y defensa) o TECHNICAL_INTERVIEW (entrevista técnica por voz). */
  readonly evaluationMode: EvaluationMode;
  /** Preguntas fijas de la entrevista técnica (3 a 8 en ese modo), en crudo. */
  readonly technicalInterviewQuestions: readonly QuestionRow[];
  /** Pesos conductual + técnica del modo TECHNICAL_INTERVIEW (suman 100). */
  readonly technicalInterviewWeights: TechnicalInterviewWeights;
  readonly behavioralPersonaId: string;
  readonly defensePersonaId: string;
  /** Datos de publicación (modalidad, ubicación, salario y listas), todos opcionales. */
  readonly posting: PostingForm;
}

export function emptyJobForm(language: Locale): JobForm {
  return {
    title: '',
    description: '',
    level: 'MID',
    stackText: '',
    language,
    category: 'ENGINEERING',
    template: 'API',
    challengeMinutes: 60,
    aiAllowed: false,
    weights: DEFAULT_ROUND_WEIGHTS,
    technicalQuestions: DEFAULT_TECHNICAL_QUESTIONS,
    behavioralTechnicalQuestions: [],
    evaluationMode: DEFAULT_EVALUATION_MODE,
    technicalInterviewQuestions: [],
    technicalInterviewWeights: DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
    behavioralPersonaId: '',
    defensePersonaId: '',
    posting: emptyPostingForm(),
  };
}

/** "react, Node ,react,\nPostgres" -> ["react", "Node", "Postgres"] (sin vacíos ni duplicados). */
export function parseStack(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    // Sin el punto final de una frase ("SQL Server." -> "SQL Server").
    const item = raw.trim().replace(/[.\s]+$/, '');
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export type JobTemplate = JobInput['template'];

/** Categorías en el orden en que se muestran (las publicables primero). */
export const JOB_CATEGORIES: readonly JobCategory[] = [
  'ENGINEERING',
  'QA',
  'PRODUCT',
  'ACCOUNTING',
  'AUDIT',
  'HR',
];

/** Familias del selector de categoría (la segunda ola completa Finanzas y Personas sin rediseño). */
export const CATEGORY_FAMILIES = [
  { id: 'technology', categories: ['ENGINEERING', 'QA'] },
  { id: 'product', categories: ['PRODUCT'] },
  { id: 'finance', categories: ['ACCOUNTING', 'AUDIT'] },
  { id: 'people', categories: ['HR'] },
] as const satisfies readonly { id: string; categories: readonly JobCategory[] }[];

export function isCategorySupported(category: JobCategory): boolean {
  return SUPPORTED_JOB_CATEGORIES.includes(category);
}

/** Plantillas que admite la categoría (isTemplateAllowed del contrato). */
export function templatesFor(category: JobCategory): JobTemplate[] {
  return (TEMPLATES_BY_CATEGORY[category] as readonly string[]).filter(
    (template): template is JobTemplate => isTemplateAllowed(category, template),
  );
}

/** Categoría que corresponde a una plantilla (para el borrador de la IA, que solo trae plantilla). */
export function categoryOfTemplate(template: JobTemplate): JobCategory {
  switch (template) {
    case 'QA':
    case 'PRODUCT':
    case 'ACCOUNTING':
    case 'AUDIT':
    case 'HR':
      return template;
    default:
      return 'ENGINEERING';
  }
}

/**
 * Cambia la categoría y deja una plantilla válida: conserva la actual si encaja y, si no, toma la
 * primera permitida (con una sola opción queda elegida sola).
 */
export function selectCategory(form: JobForm, category: JobCategory): JobForm {
  if (!isCategorySupported(category)) return form;
  const allowed = templatesFor(category);
  const template = allowed.includes(form.template) ? form.template : (allowed[0] ?? form.template);
  return { ...form, category, template };
}

export type StackProblem =
  | { readonly kind: 'required' }
  | { readonly kind: 'tooMany' }
  | { readonly kind: 'tooLong'; readonly item: string };

/** Por qué el stack no pasa el contrato, para decirlo con precisión (o null si está bien). */
export function stackProblem(stack: readonly string[]): StackProblem | null {
  if (stack.length === 0) return { kind: 'required' };
  if (stack.length > STACK_MAX_ITEMS) return { kind: 'tooMany' };
  const long = stack.find((item) => item.length > STACK_ITEM_MAX_LENGTH);
  return long === undefined ? null : { kind: 'tooLong', item: long };
}

/** Vuelca el borrador de la IA en el formulario sin tocar lo que no propone (pesos, personas). */
export function applyDraft(form: JobForm, draft: JobDraft): JobForm {
  // Manda la categoría que propone el asistente si encaja con su plantilla; si no, la del
  // formulario cuando sirve, y si tampoco, la que corresponde a la plantilla.
  const category =
    draft.category !== undefined && isTemplateAllowed(draft.category, draft.template)
      ? draft.category
      : isTemplateAllowed(form.category, draft.template)
        ? form.category
        : categoryOfTemplate(draft.template);
  return {
    ...form,
    title: draft.title,
    description: draft.description,
    level: draft.level,
    stackText: draft.stack.join(', '),
    category,
    template: draft.template,
    posting: applyDraftPosting(form.posting, draft),
  };
}

/**
 * Datos de publicación del borrador: una lista que el asistente trae llena reemplaza a la del
 * formulario; una vacía (o una API vieja que no la manda) deja lo que ya había. La modalidad y el
 * tipo de contrato solo cambian si el texto los decía. Salario y ubicación nunca se tocan.
 */
function applyDraftPosting(posting: PostingForm, draft: JobDraft): PostingForm {
  const list = (next: readonly string[] | undefined, current: readonly string[]) =>
    next !== undefined && next.length > 0 ? [...next] : current;
  return {
    ...posting,
    responsibilities: list(draft.responsibilities, posting.responsibilities),
    requirements: list(draft.requirements, posting.requirements),
    benefits: list(draft.benefits, posting.benefits),
    workplaceType: draft.workplaceType ?? posting.workplaceType,
    employmentType: draft.employmentType ?? posting.employmentType,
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

/**
 * Entrevistadores por defecto: si una ronda no tiene a nadie elegido, queda el primero que encaja
 * con el idioma de la vacante. Así el paso llega con una opción ya marcada (casi siempre hay una
 * sola por ronda) y la persona solo cambia si quiere. Lo ya elegido no se toca.
 */
export function withDefaultPersonas(form: JobForm, personas: readonly Persona[]): JobForm {
  const first = (role: Persona['role']) => personasFor(personas, role, form.language)[0]?.id ?? '';
  return {
    ...form,
    behavioralPersonaId: form.behavioralPersonaId || first('BEHAVIORAL'),
    defensePersonaId: form.defensePersonaId || first('DEFENSE'),
  };
}

export function isTechnicalInterview(form: Pick<JobForm, 'evaluationMode'>): boolean {
  return form.evaluationMode === 'TECHNICAL_INTERVIEW';
}

/**
 * Pasos del asistente: datos, evaluación técnica (modo + reto o preguntas), rondas y pesos (dependen
 * del modo) y entrevistadores.
 */
export const JOB_STEPS = ['data', 'evaluation', 'rounds', 'interviewers'] as const;
export type JobStep = (typeof JOB_STEPS)[number];

/** Campos del contrato que valida cada paso (mismo orden que JOB_STEPS). */
export const STEP_FIELDS = [
  [
    'category',
    'title',
    'description',
    'level',
    'stack',
    'language',
    'workplaceType',
    'employmentType',
    'location',
    'salary',
    'showSalary',
    'responsibilities',
    'requirements',
    'benefits',
  ],
  ['evaluationMode', 'template', 'challengeMinutes', 'aiAllowed', 'technicalInterviewQuestions'],
  ['weights', 'technicalQuestions', 'behavioralTechnicalQuestions', 'technicalInterviewWeights'],
  ['behavioralPersonaId', 'defensePersonaId'],
] as const;

export type JobField = (typeof STEP_FIELDS)[number][number];

/**
 * Valores en la forma del contrato (stack ya como lista). En TECHNICAL_INTERVIEW la ronda conductual
 * no lleva preguntas técnicas cortas (0); en CHALLENGE no se envían las preguntas de la entrevista
 * técnica (el borrador del editor se queda en el formulario por si se vuelve a cambiar de modo).
 */
export function toJobValues(form: JobForm): Record<JobField, unknown> {
  const technical = isTechnicalInterview(form);
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    level: form.level,
    stack: parseStack(form.stackText),
    language: form.language,
    category: form.category,
    weights: form.weights,
    // Con preguntas escritas, la cantidad es la de la lista (la API aplica la misma regla).
    technicalQuestions: technical
      ? 0
      : form.behavioralTechnicalQuestions.length > 0
        ? form.behavioralTechnicalQuestions.length
        : form.technicalQuestions,
    behavioralTechnicalQuestions: technical
      ? []
      : shortTextsFromRows(form.behavioralTechnicalQuestions),
    evaluationMode: form.evaluationMode,
    technicalInterviewQuestions: technical
      ? questionsFromRows(form.technicalInterviewQuestions)
      : [],
    technicalInterviewWeights: form.technicalInterviewWeights,
    template: form.template,
    challengeMinutes: form.challengeMinutes,
    aiAllowed: form.aiAllowed,
    behavioralPersonaId: form.behavioralPersonaId,
    defensePersonaId: form.defensePersonaId,
    ...postingValues(form.posting),
  };
}

/**
 * Esquema del paso: solo sus campos, con las mismas reglas que la API. jobInputSchema tiene
 * refinamientos (categoría/plantilla) y Zod 4 no deja hacer `.pick` sobre él, así que se parte de
 * jobPatchSchema (mismos campos, sin defaults ni refinamientos) y la regla cruzada va aparte.
 */
export function stepSchema(step: number) {
  const fields = STEP_FIELDS[step] ?? [];
  const mask = Object.fromEntries(fields.map((f) => [f, true])) as Partial<Record<JobField, true>>;
  return jobPatchSchema.required().pick(mask);
}

/**
 * Valida un paso. El esquema es estricto (strictObject), así que se le pasan SOLO los campos del
 * paso: con el resto, cualquier clave de otro paso contaría como desconocida.
 */
export function validateJobStep(form: JobForm, step: number) {
  const fields: readonly JobField[] = STEP_FIELDS[step] ?? [];
  const all = toJobValues(form);
  const values = Object.fromEntries(fields.map((f) => [f, all[f]])) as Record<JobField, unknown>;
  const result = validateForm(stepSchema(step), values);
  // Reglas cruzadas del contrato (las mismas refine de jobInputSchema).
  const extra: FieldErrors<JobField> = {};
  if (fields.includes('category') && !isCategorySupported(form.category)) {
    extra.category = { kind: 'invalid' };
  }
  if (fields.includes('template') && !isTemplateAllowed(form.category, form.template)) {
    extra.template = { kind: 'invalid' };
  }
  if (
    fields.includes('behavioralTechnicalQuestions') &&
    !isTechnicalInterview(form) &&
    firstShortProblem(form.behavioralTechnicalQuestions) >= 0
  ) {
    extra.behavioralTechnicalQuestions = { kind: 'invalid' };
  }
  if (
    fields.includes('technicalInterviewQuestions') &&
    isTechnicalInterview(form) &&
    questionListProblem(form.technicalInterviewQuestions) !== null
  ) {
    extra.technicalInterviewQuestions = { kind: 'invalid' };
  }
  if (Object.keys(extra).length === 0) return result;
  return { ok: false as const, errors: { ...extra, ...(result.ok ? {} : result.errors) } };
}

/** Cuerpo final del POST /jobs, validado con el contrato. */
export function buildJobInput(form: JobForm, status: 'DRAFT' | 'OPEN') {
  const parsed = jobInputSchema.safeParse({ ...toJobValues(form), status });
  if (!parsed.success || parsed.data.behavioralTechnicalQuestions.length > 0) return parsed;
  // Sin preguntas escritas no se manda el campo: una API anterior (la web se despliega primero)
  // rechaza las claves que no conoce.
  const { behavioralTechnicalQuestions, ...rest } = parsed.data;
  void behavioralTechnicalQuestions;
  return { ...parsed, data: rest as typeof parsed.data };
}

/**
 * 422 de POST/PATCH /jobs: la API rechaza la combinación categoría/plantilla (la misma regla del
 * contrato). El cuerpo trae `bad_request` y un mensaje; se deduce a qué campo apunta.
 */
export function jobRejection(error: { status: number; message: string }): JobField | null {
  if (error.status !== 422) return null;
  return /category/i.test(error.message) ? 'category' : 'template';
}
