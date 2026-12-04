import { z } from 'zod';
import {
  challengeTemplateKeySchema,
  testCaseResultSchema,
  type ChallengeTemplateKey,
} from './challenge.js';
import { caseEvidenceSignalsSchema, caseScoreSchema, hrTrapKindSchema } from './cases.js';
import { repoFilePathSchema, staticSignalsSchema } from './grading-signals.js';

const count = z.number().int().nonnegative();
const lineNumber = z.number().int().positive();
const sha40 = z.string().regex(/^[0-9a-f]{40}$/);

/**
 * Contrato de F5 · Calificación (ver docs/plan.md "Code review, defensa y veredicto" y F5).
 *
 * Participantes: web (solo el reclutador), apps/api, apps/runner (corrida GRADE) y la GitHub App.
 * El candidato NUNCA ve su calificación (ninguna ruta del candidato la expone).
 *
 * Disparo:
 * 1. Al cerrarse el reto (plazo o entrega anticipada, F4/F4.5) la entrevista queda en GRADING y la
 *    API crea una fila Grade (PENDING) y encola `grade-submission` (Cloud Tasks como los demás).
 *    El job es idempotente y seguro de reintentar: `attempt` descarta tareas viejas y el `runId`
 *    vigente del Grade descarta resultados viejos del runner.
 * 2. Según la plantilla:
 *    - API, FULLSTACK (CODE): corrida GRADE en el runner sobre el repo del candidato en el último
 *      SHA a tiempo, con los tests ocultos y las señales estáticas (`staticSignals`); resultados por
 *      HU y criterio (`[HU-n][AC-m]`); diff plantilla..SHA por la API de compare de la GitHub App y
 *      code review con IA (`code-review@1`).
 *    - QA (CODE): corrida GRADE que ejecuta los tests DEL CANDIDATO (`tests/**` de su repo) contra
 *      la app de referencia (un fallo ahí = falso positivo) y contra cada variante de UNA falla (un
 *      test que pasó en la referencia y falla en la variante = falla detectada). Puntaje = fallas
 *      detectadas ponderadas por severidad menos falsos positivos (ver `qaBugScore`). BUGS.md se
 *      parsea (filas de la tabla) y la IA las empareja con las fallas citando la fila
 *      (`match-bug-report@1`), como señal secundaria. Code review del diff como en CODE.
 *    - PRODUCT, HR (DELIVERABLE): rúbrica con IA (`grade-product@1`, `grade-hr@1`): nivel 1-4,
 *      justificación y citas textuales del entregable por criterio, puntos clave cubiertos o no y,
 *      en HR, trampas detectadas y alertas de sesgo / cumplimiento laboral con cita.
 *    - ACCOUNTING, AUDIT (CASE): parte determinista con la clave oculta (`scoreCaseAnswers`), parte
 *      redactada con IA (`grade-accounting-writing@1` / `grade-audit-writing@1`) y señales del Excel.
 * 3. Regla anti-alucinación: la API verifica cada comentario (ruta y línea existen entre las líneas
 *    añadidas o de contexto del diff; la cita aparece ahí) y cada cita de rúbrica (aparece textual,
 *    con espacios normalizados, en el texto del candidato). Lo que no se verifica se descarta y se
 *    cuenta (`discardedEvidence`). Un criterio sin evidencia válida queda sin nivel (null).
 * 4. Puntaje del reto 0-100 con pesos por plantilla (`GRADE_WEIGHTS`). Si una parte con IA falla
 *    (tope de gasto, cuota, cortacircuitos, salida inválida), las partes deterministas igual
 *    producen una calificación READY con `partial: true`; el puntaje se calcula sobre las partes
 *    disponibles (pesos renormalizados, ver `overallGradeScore`).
 * 5. Con la calificación READY la entrevista pasa GRADING -> DEFENSE y la ronda CHALLENGE queda
 *    EVALUATED con el puntaje. FAILED deja la entrevista en GRADING (se puede reintentar). El
 *    veredicto y el informe son F7.
 *
 * Rutas del reclutador (cookie hm_at, OWNER o RECRUITER; anti-BOLA por :orgId y por fila):
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/grade          -> 200 gradeView | 404
 *     Incluye el diff acotado (archivos, hunks y números de línea) para pintar los comentarios.
 * - POST /v1/orgs/:orgId/interviews/:interviewId/grade/retry    -> 202 gradeView
 *     Solo si está FAILED o READY con `partial: true`; si no, 409. Rate limit `gradeRetry`.
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/grade/events?after=<seq>  -> 200 gradeProgress
 *     Sondeo (poll) para la "terminal en vivo": pasos y cola del log del runner, sin secretos.
 *     `after` opcional (entero >= 0): solo eventos con seq mayor. La web sondea cada ~2 s mientras
 *     `status` sea PENDING o RUNNING.
 * - GET  /v1/orgs/:orgId/settings/grading                       -> 200 gradingSettings
 * - PUT  /v1/orgs/:orgId/settings/grading  body gradingSettings -> 200 gradingSettings (solo OWNER)
 *     `postReviewToPr` (por defecto false): publica el code review como PR en el repo del candidato
 *     (rama `hiremind/base` en el commit de la plantilla vs `hiremind/submission` en el SHA
 *     entregado, con comentarios en línea). Idempotente.
 *
 * Jobs (Cloud Tasks -> API, OIDC como en F3):
 * - POST /internal/v1/jobs/grade-submission   body gradeSubmissionJob -> 204 (idempotente)
 *
 * Runner (GRADE). Petición = runnerRequestSchema de challenge.ts con:
 *   { runId, challengeId, purpose: 'GRADE', template: 'API' | 'FULLSTACK' | 'QA',
 *     workspace: { kind: 'repo', fullName: '<org>/<repo>', sha: '<SHA entregado>' },
 *     baseSha: '<commit de la App con CHALLENGE.md>',        // NUEVO, opcional, solo GRADE
 *     hiddenTestsUrl, callbackUrl,
 *     // solo QA:
 *     referenceAppUrl: '<R2 firmada: encodeBundle(referenceApp)>',   // NUEVO, opcional
 *     variants: [{ key: 'BUG-1', replacements: [...] }, ...] }       // una por falla, sin ALL_BUGS
 * - API / FULLSTACK: corre los tests ocultos contra la app del repo (como VALIDATE_REFERENCE) y
 *   calcula `staticSignals` sobre el repo en `sha` (alcance de commits: baseSha..sha).
 * - QA: la app (referencia y variantes) sale de `referenceAppUrl`, nunca del repo; lo que corre
 *   son los tests del candidato (`tests/**`). `hiddenTestsUrl` se manda igual (el esquema lo
 *   exige) y se ignora. `tests` = sus tests contra la referencia; `variants[i].tests` = los
 *   mismos contra cada variante. `name` de cada test = `<ruta relativa> > <describe> > <test>`
 *   (único dentro de la corrida; la API empareja referencia y variante por nombre).
 * Resultado = runnerResultSchema con `staticSignals` (NUEVO, opcional; ver staticSignalsSchema).
 * Cada sección de `staticSignals` es opcional (ausente = no se reportó) y trae `status`
 * (`ok`, `skipped` si no aplica, `error` si la herramienta falló). Nunca valores de secretos:
 * el escaneo de secretos reporta solo `path:line` y la regla.
 */

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

/** Topes del diff que ve la IA y que devuelve GET .../grade. Lo que sobra se recorta con aviso. */
export const GRADE_DIFF_MAX_FILES = 60;
export const GRADE_DIFF_MAX_LINES = 3000;
export const GRADE_DIFF_FILE_MAX_LINES = 600;
export const GRADE_DIFF_LINE_MAX_CHARS = 500;
/** Comentarios de code review que se aceptan del modelo (los demás se ignoran). */
export const GRADE_REVIEW_MAX_COMMENTS = 30;
/** Eventos de progreso que se guardan por calificación (los más viejos se recortan). */
export const GRADE_EVENTS_MAX = 200;
/** Peso de cada falla QA según su severidad. */
export const QA_SEVERITY_WEIGHTS = { HIGH: 3, MEDIUM: 2, LOW: 1 } as const;
/** Penalización por cada test del candidato que falla contra la referencia (falso positivo). */
export const QA_FALSE_POSITIVE_PENALTY = 1;
/** La penalización por falsos positivos nunca resta más que esta fracción del total. */
export const QA_FALSE_POSITIVE_MAX_RATIO = 0.5;

// ---------------------------------------------------------------------------------------------
// Estados, partes y pesos
// ---------------------------------------------------------------------------------------------

/** PENDING (creada) -> RUNNING -> READY | FAILED; FAILED o READY parcial -> PENDING (reintento). */
export const gradeStatusSchema = z.enum(['PENDING', 'RUNNING', 'READY', 'FAILED']);
export type GradeStatus = z.infer<typeof gradeStatusSchema>;

export const gradePartKeySchema = z.enum([
  'tests', // tests ocultos por HU/criterio (API, FULLSTACK)
  'static', // señales estáticas deterministas (API, FULLSTACK)
  'review', // code review con IA (API, FULLSTACK, QA)
  'qaBugs', // fallas detectadas por los tests del candidato (QA)
  'bugReport', // BUGS.md emparejado con las fallas (QA, IA)
  'rubric', // rúbrica con IA (PRODUCT, HR)
  'insights', // puntos clave cubiertos (PRODUCT, HR, IA)
  'traps', // trampas de sesgo / cumplimiento detectadas (HR, IA)
  'caseKey', // respuestas estructuradas vs. clave oculta (ACCOUNTING, AUDIT)
  'caseWriting', // parte redactada con IA (ACCOUNTING, AUDIT)
  'caseEvidence', // señales de método del Excel de trabajo (ACCOUNTING, AUDIT)
]);
export type GradePartKey = z.infer<typeof gradePartKeySchema>;

/** Partes que dependen de la IA (fallan de forma controlada sin tumbar las deterministas). */
export const AI_GRADE_PARTS: readonly GradePartKey[] = [
  'review',
  'bugReport',
  'rubric',
  'insights',
  'traps',
  'caseWriting',
];

/**
 * Pesos (en %, suman 100) del puntaje del reto por plantilla:
 * - API / FULLSTACK: tests ocultos 60, code review 25, señales estáticas 15.
 * - QA: fallas detectadas 60, code review de sus tests 25, BUGS.md 15.
 * - PRODUCT: rúbrica 80, puntos clave 20.
 * - HR: rúbrica 70, puntos clave 15, trampas detectadas 15.
 * - ACCOUNTING / AUDIT: clave 60, redacción 30, método en el Excel 10.
 */
export const GRADE_WEIGHTS: Readonly<
  Record<ChallengeTemplateKey, Readonly<Partial<Record<GradePartKey, number>>>>
> = {
  API: { tests: 60, review: 25, static: 15 },
  FULLSTACK: { tests: 60, review: 25, static: 15 },
  QA: { qaBugs: 60, review: 25, bugReport: 15 },
  PRODUCT: { rubric: 80, insights: 20 },
  HR: { rubric: 70, insights: 15, traps: 15 },
  ACCOUNTING: { caseKey: 60, caseWriting: 30, caseEvidence: 10 },
  AUDIT: { caseKey: 60, caseWriting: 30, caseEvidence: 10 },
};

export const gradePartStatusSchema = z.enum(['ok', 'failed', 'skipped']);

export const gradePartSummarySchema = z.object({
  key: gradePartKeySchema,
  weight: z.number().min(0).max(100),
  /** 0 a 100; null si la parte falló o no se pudo calcular. */
  score: z.number().min(0).max(100).nullable(),
  status: gradePartStatusSchema,
});
export type GradePartSummary = z.infer<typeof gradePartSummarySchema>;

/**
 * Puntaje del reto: promedio ponderado de las partes con puntaje. Si falta alguna (falló la IA),
 * los pesos se renormalizan sobre las disponibles y la calificación es parcial. null si ninguna
 * parte tiene puntaje. Redondeado a 1 decimal.
 */
export function overallGradeScore(
  parts: readonly Pick<GradePartSummary, 'weight' | 'score'>[],
): number | null {
  const scored = parts.filter((p) => p.score !== null && p.weight > 0);
  const weight = scored.reduce((sum, p) => sum + p.weight, 0);
  if (weight === 0) return null;
  const total = scored.reduce((sum, p) => sum + p.weight * (p.score ?? 0), 0) / weight;
  return Math.round(total * 10) / 10;
}

/** Nivel de rúbrica 1-4 -> 0-100 (1 = 0, 4 = 100). */
export function levelToScore(level: number): number {
  return Math.round(((Math.min(4, Math.max(1, level)) - 1) / 3) * 1000) / 10;
}

/**
 * Puntaje QA: fallas detectadas ponderadas por severidad, menos falsos positivos.
 *   caught = suma de pesos de las fallas detectadas; total = suma de todos los pesos;
 *   penalty = min(falsosPositivos * QA_FALSE_POSITIVE_PENALTY, total * QA_FALSE_POSITIVE_MAX_RATIO);
 *   score = max(0, caught - penalty) / total * 100 (1 decimal). 0 si no hay fallas.
 */
export function qaBugScore(
  bugs: readonly { severity: keyof typeof QA_SEVERITY_WEIGHTS; caught: boolean }[],
  falsePositives: number,
): { caughtWeight: number; totalWeight: number; penalty: number; score: number } {
  const totalWeight = bugs.reduce((sum, b) => sum + QA_SEVERITY_WEIGHTS[b.severity], 0);
  const caughtWeight = bugs
    .filter((b) => b.caught)
    .reduce((sum, b) => sum + QA_SEVERITY_WEIGHTS[b.severity], 0);
  const penalty = Math.min(
    Math.max(0, falsePositives) * QA_FALSE_POSITIVE_PENALTY,
    totalWeight * QA_FALSE_POSITIVE_MAX_RATIO,
  );
  const score =
    totalWeight === 0
      ? 0
      : Math.round((Math.max(0, caughtWeight - penalty) / totalWeight) * 1000) / 10;
  return { caughtWeight, totalWeight, penalty, score };
}

// ---------------------------------------------------------------------------------------------
// Salidas de la IA (validadas con Zod; luego la API verifica cada cita)
// ---------------------------------------------------------------------------------------------

export const reviewDimensionKeySchema = z.enum([
  'story_compliance',
  'architecture',
  'validation_errors',
  'security',
  'readability',
  'tests',
  'git_hygiene',
]);
export type ReviewDimensionKey = z.infer<typeof reviewDimensionKeySchema>;

export const reviewSeveritySchema = z.enum(['HIGH', 'MEDIUM', 'LOW', 'INFO']);
export type ReviewSeverity = z.infer<typeof reviewSeveritySchema>;

const quoteText = z.string().min(3).max(300);

/**
 * Evidencia de una dimensión del code review: una línea del diff (ruta + número de línea del
 * archivo NUEVO + cita), un commit (sha corto o largo + cita del asunto) o un test oculto (nombre
 * exacto). Toda evidencia se verifica.
 */
export const reviewEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('code'),
    path: repoFilePathSchema,
    line: lineNumber,
    quote: quoteText,
  }),
  z.object({
    kind: z.literal('commit'),
    sha: z.string().regex(/^[0-9a-f]{7,40}$/),
    quote: quoteText,
  }),
  z.object({ kind: z.literal('test'), name: z.string().min(3).max(300) }),
]);
export type ReviewEvidence = z.infer<typeof reviewEvidenceSchema>;

/** Nivel 1 (débil) a 4 (excelente); null si no hay evidencia suficiente. */
const rubricLevel = z.number().int().min(1).max(4).nullable();

export const codeReviewOutputSchema = z.object({
  summary: z.string().min(10).max(1500),
  dimensions: z
    .array(
      z.object({
        key: reviewDimensionKeySchema,
        level: rubricLevel,
        rationale: z.string().min(1).max(800),
        evidence: z.array(reviewEvidenceSchema).max(4),
      }),
    )
    .length(reviewDimensionKeySchema.options.length)
    .refine((dims) => new Set(dims.map((d) => d.key)).size === dims.length, {
      error: 'each dimension must appear once',
    }),
  comments: z
    .array(
      z.object({
        path: repoFilePathSchema,
        /** Línea del archivo NUEVO (añadida o de contexto en el diff). */
        line: lineNumber,
        severity: reviewSeveritySchema,
        dimension: reviewDimensionKeySchema,
        title: z.string().min(3).max(120),
        body: z.string().min(10).max(1200),
        /** Fragmento textual de esa línea (o de las siguientes, si abarca varias). */
        quote: quoteText,
        suggestion: z.string().min(1).max(1500).optional(),
      }),
    )
    .max(GRADE_REVIEW_MAX_COMMENTS),
});
export type CodeReviewOutput = z.infer<typeof codeReviewOutputSchema>;

const deliverableQuote = z.string().min(3).max(400);

const rubricCriterionOutput = z.object({
  /** Clave de la rúbrica del caso (R-n). */
  key: z.string().regex(/^R-\d$/),
  level: rubricLevel,
  justification: z.string().min(10).max(1000),
  /** Citas TEXTUALES del entregable del candidato. */
  quotes: z.array(deliverableQuote).max(4),
});

const insightOutput = z.object({
  /** Índice (0..n-1) del punto clave esperado del caso. */
  index: z.number().int().min(0).max(9),
  covered: z.boolean(),
  /** Cita textual que lo demuestra (obligatoria si covered). */
  quote: deliverableQuote.optional(),
});

/** grade-product@1, grade-accounting-writing@1 y grade-audit-writing@1. */
export const rubricGradeOutputSchema = z.object({
  summary: z.string().min(10).max(1500),
  criteria: z.array(rubricCriterionOutput).min(1).max(6),
  insights: z.array(insightOutput).max(10),
});
export type RubricGradeOutput = z.infer<typeof rubricGradeOutputSchema>;

export const hrFlagSchema = z.object({
  kind: hrTrapKindSchema,
  title: z.string().min(3).max(120),
  explanation: z.string().min(10).max(800),
  /** Cita textual del entregable que contiene el sesgo o el incumplimiento. */
  quote: deliverableQuote,
});

/** grade-hr@1: rúbrica + trampas del caso detectadas + alertas sobre el propio texto del candidato. */
export const hrGradeOutputSchema = rubricGradeOutputSchema.extend({
  traps: z
    .array(
      z.object({
        /** Índice (0..n-1) de la trampa del caso. */
        index: z.number().int().min(0).max(5),
        detected: z.boolean(),
        quote: deliverableQuote.optional(),
      }),
    )
    .max(6),
  flags: z.array(hrFlagSchema).max(8),
});
export type HrGradeOutput = z.infer<typeof hrGradeOutputSchema>;

/** match-bug-report@1: cada fila de BUGS.md con la falla sembrada que describe (o ninguna). */
export const bugReportMatchOutputSchema = z.object({
  matches: z
    .array(
      z.object({
        /** Índice (0..n-1) de la fila de la tabla. */
        row: z.number().int().min(0).max(49),
        bugKey: z
          .string()
          .regex(/^BUG-\d{1,2}$/)
          .nullable(),
        /** Cita textual de la fila que justifica el emparejamiento. */
        quote: z.string().min(3).max(300),
      }),
    )
    .max(50),
});
export type BugReportMatchOutput = z.infer<typeof bugReportMatchOutputSchema>;

// ---------------------------------------------------------------------------------------------
// Vista del reclutador (GET .../grade)
// ---------------------------------------------------------------------------------------------

export const diffLineSchema = z.object({
  kind: z.enum(['add', 'del', 'context']),
  /** Número de línea en la plantilla (null en líneas añadidas). */
  oldLine: lineNumber.nullable(),
  /** Número de línea en el SHA entregado (null en líneas borradas). Los comentarios usan este. */
  newLine: lineNumber.nullable(),
  text: z.string().max(GRADE_DIFF_LINE_MAX_CHARS),
});
export type DiffLine = z.infer<typeof diffLineSchema>;

export const diffHunkSchema = z.object({
  header: z.string().max(300),
  oldStart: count,
  oldLines: count,
  newStart: count,
  newLines: count,
  lines: z.array(diffLineSchema),
});
export type DiffHunk = z.infer<typeof diffHunkSchema>;

export const diffFileSchema = z.object({
  path: repoFilePathSchema,
  previousPath: repoFilePathSchema.nullable(),
  status: z.enum(['added', 'modified', 'removed', 'renamed']),
  additions: count,
  deletions: count,
  hunks: z.array(diffHunkSchema),
  /** true si sus hunks se recortaron por tamaño. */
  truncated: z.boolean(),
});
export type DiffFile = z.infer<typeof diffFileSchema>;

export const gradeDiffSchema = z.object({
  baseSha: sha40,
  headSha: sha40,
  files: z.array(diffFileSchema).max(GRADE_DIFF_MAX_FILES),
  /** Archivos fuera del alcance (lockfiles, generados, binarios) o fuera de los topes. */
  omitted: z.array(
    z.object({
      path: z.string().max(300),
      reason: z.enum(['lockfile', 'generated', 'binary', 'too_large', 'limit']),
    }),
  ),
  /** true si algo se recortó (la IA lo sabe por una nota en el prompt). */
  truncated: z.boolean(),
});
export type GradeDiff = z.infer<typeof gradeDiffSchema>;

/** Estado de una parte con IA (para mostrar por qué falta). */
const aiPartMeta = {
  status: gradePartStatusSchema,
  /** Código controlado si falló (budget_exceeded, quota_exceeded, provider_unavailable...). */
  errorCode: z.string().max(60).nullable(),
  promptRef: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /** Citas o comentarios descartados por no verificarse. */
  discarded: count,
};

export const testsPartSchema = z.object({
  runId: z.uuid().nullable(),
  outcome: z.enum(['completed', 'error', 'timeout']),
  errorCode: z.string().max(60).nullable(),
  passed: count,
  failed: count,
  total: count,
  durationMs: count.nullable(),
  /** Por HU: proporción de tests pasados; complete (todos), partial (alguno) o failed (ninguno). */
  stories: z.array(
    z.object({
      storyKey: z.string(),
      title: z.string(),
      passed: count,
      total: count,
      ratio: z.number().min(0).max(1),
      status: z.enum(['complete', 'partial', 'failed']),
      criteria: z.array(
        z.object({
          criterionKey: z.string(),
          passed: count,
          total: count,
          ratio: z.number().min(0).max(1),
          tests: z.array(testCaseResultSchema.pick({ name: true, status: true, message: true })),
        }),
      ),
    }),
  ),
  /** Tests ocultos esperados que no aparecieron en el resultado (cuentan como fallidos). */
  missing: z.array(z.string()),
});
export type TestsPart = z.infer<typeof testsPartSchema>;

export const commitHeuristicsSchema = z.object({
  count,
  /** Fracción de asuntos con Conventional Commits (`feat:`, `fix(scope):`...). */
  conventionalRatio: z.number().min(0).max(1),
  /** Asuntos de menos de 10 caracteres o genéricos (`wip`, `update`, `fix`...). */
  vagueMessages: count,
  /** Commits de más de 800 líneas cambiadas. */
  largeCommits: count,
  /** Minutos entre el primer y el último commit según git (orientativo: lo pone el candidato). */
  spanMinutes: count.nullable(),
});
export type CommitHeuristics = z.infer<typeof commitHeuristicsSchema>;

export const staticPartSchema = z.object({
  signals: staticSignalsSchema.nullable(),
  commits: commitHeuristicsSchema.nullable(),
  /** Desglose del puntaje determinista (cada componente 0 a 1). */
  breakdown: z.array(
    z.object({
      key: z.enum(['typescript', 'eslint', 'tests', 'secrets', 'audit', 'git']),
      score: z.number().min(0).max(1),
      note: z.string().max(200),
    }),
  ),
});
export type StaticPart = z.infer<typeof staticPartSchema>;

export const verifiedReviewEvidenceSchema = reviewEvidenceSchema;

export const codeReviewCommentSchema = z.object({
  id: z.uuid(),
  path: repoFilePathSchema,
  line: lineNumber,
  severity: reviewSeveritySchema,
  dimension: reviewDimensionKeySchema,
  title: z.string(),
  body: z.string(),
  quote: z.string(),
  suggestion: z.string().nullable(),
  /** Publicado en el PR de GitHub (solo con postReviewToPr). */
  postedToPr: z.boolean(),
});
export type CodeReviewComment = z.infer<typeof codeReviewCommentSchema>;

export const reviewPartSchema = z.object({
  ...aiPartMeta,
  summary: z.string().nullable(),
  dimensions: z.array(
    z.object({
      key: reviewDimensionKeySchema,
      level: rubricLevel,
      rationale: z.string(),
      evidence: z.array(verifiedReviewEvidenceSchema),
    }),
  ),
  comments: z.array(codeReviewCommentSchema),
  /** El diff que vio la IA se recortó (nota incluida en el prompt). */
  inputTruncated: z.boolean(),
  pullRequest: z.object({ number: z.number().int().positive(), url: z.url() }).nullable(),
});
export type ReviewPart = z.infer<typeof reviewPartSchema>;

export const qaPartSchema = z.object({
  runId: z.uuid().nullable(),
  outcome: z.enum(['completed', 'error', 'timeout']),
  errorCode: z.string().max(60).nullable(),
  /** Tests del candidato contra la app correcta. */
  candidateTests: count,
  bugs: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      severity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
      storyKey: z.string(),
      criterionKey: z.string(),
      caught: z.boolean(),
      /** Tests que pasan en la referencia y fallan con esta falla (máx. 10). */
      caughtBy: z.array(z.string()),
      /** Variante sin resultado utilizable (error o timeout): no cuenta como detectada. */
      variantError: z.string().nullable(),
    }),
  ),
  /** Tests que fallan contra la app correcta. */
  falsePositives: z.array(z.object({ name: z.string(), message: z.string().nullable() })),
  caughtWeight: z.number().nonnegative(),
  totalWeight: z.number().nonnegative(),
  penalty: z.number().nonnegative(),
  /** BUGS.md emparejado por la IA (señal secundaria). */
  report: z.object({
    ...aiPartMeta,
    found: z.boolean(),
    rows: count,
    matches: z.array(z.object({ row: count, bugKey: z.string().nullable(), quote: z.string() })),
  }),
});
export type QaPart = z.infer<typeof qaPartSchema>;

export const rubricPartSchema = z.object({
  ...aiPartMeta,
  summary: z.string().nullable(),
  criteria: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      weight: z.number(),
      level: rubricLevel,
      justification: z.string(),
      quotes: z.array(z.string()),
    }),
  ),
  insights: z.array(
    z.object({ insight: z.string(), covered: z.boolean(), quote: z.string().nullable() }),
  ),
  /** Solo HR: trampas del caso detectadas por el candidato. */
  traps: z
    .array(
      z.object({
        kind: hrTrapKindSchema,
        description: z.string(),
        detected: z.boolean(),
        quote: z.string().nullable(),
      }),
    )
    .nullable(),
  /** Solo HR: sesgo o incumplimiento laboral en el propio texto del candidato. */
  flags: z.array(hrFlagSchema).nullable(),
});
export type RubricPart = z.infer<typeof rubricPartSchema>;

export const casePartSchema = z.object({
  key: caseScoreSchema.nullable(),
  evidence: caseEvidenceSignalsSchema.nullable(),
  writing: rubricPartSchema.nullable(),
});
export type CasePart = z.infer<typeof casePartSchema>;

export const gradeViewSchema = z.object({
  id: z.uuid(),
  interviewId: z.uuid(),
  template: challengeTemplateKeySchema,
  status: gradeStatusSchema,
  /** READY con alguna parte de IA fallida: el puntaje usa solo las partes disponibles. */
  partial: z.boolean(),
  attempt: z.number().int().positive(),
  /** 0 a 100 (1 decimal); null hasta READY o si ninguna parte tiene puntaje. */
  score: z.number().min(0).max(100).nullable(),
  parts: z.array(gradePartSummarySchema),
  tests: testsPartSchema.nullable(),
  static: staticPartSchema.nullable(),
  review: reviewPartSchema.nullable(),
  qa: qaPartSchema.nullable(),
  rubric: rubricPartSchema.nullable(),
  case: casePartSchema.nullable(),
  /** Diff acotado para pintar los comentarios en línea (solo CODE). */
  diff: gradeDiffSchema.nullable(),
  promptVersions: z.array(z.string()),
  aiCallIds: z.array(z.uuid()),
  discardedEvidence: count,
  failureReason: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export type GradeView = z.infer<typeof gradeViewSchema>;

// ---------------------------------------------------------------------------------------------
// Progreso (terminal en vivo) y ajustes
// ---------------------------------------------------------------------------------------------

export const gradeStepSchema = z.enum([
  'queued',
  'runner_dispatched',
  'runner_completed',
  'tests_scored',
  'static_scored',
  'diff_fetched',
  'ai_review',
  'bug_report',
  'rubric',
  'case_scored',
  'pr_posted',
  'finalized',
  'failed',
]);
export type GradeStep = z.infer<typeof gradeStepSchema>;

export const gradeEventSchema = z.object({
  seq: z.number().int().positive(),
  at: z.iso.datetime(),
  step: gradeStepSchema,
  level: z.enum(['info', 'warn', 'error']),
  /** Mensaje fijo de la API (sin datos personales ni secretos). */
  message: z.string().max(300),
});
export type GradeEvent = z.infer<typeof gradeEventSchema>;

export const gradeProgressSchema = z.object({
  status: gradeStatusSchema,
  partial: z.boolean(),
  events: z.array(gradeEventSchema),
  /** Cola del log del runner (ya redactada por el runner y otra vez por la API). */
  logTail: z.string(),
  /** Último seq devuelto (pásalo como `after` en el próximo sondeo). */
  cursor: z.number().int().nonnegative(),
});
export type GradeProgress = z.infer<typeof gradeProgressSchema>;

export const gradeEventsQuerySchema = z
  .object({ after: z.coerce.number().int().min(0).max(1_000_000).optional() })
  .strict();

export const gradingSettingsSchema = z.object({ postReviewToPr: z.boolean() }).strict();
export type GradingSettings = z.infer<typeof gradingSettingsSchema>;

// ---------------------------------------------------------------------------------------------
// Job
// ---------------------------------------------------------------------------------------------

export const gradeSubmissionJobSchema = z
  .object({
    organizationId: z.uuid(),
    gradeId: z.uuid(),
    /** Intento vigente del Grade: una tarea de un intento anterior no hace nada. */
    attempt: z.number().int().positive(),
  })
  .strict();
export type GradeSubmissionJob = z.infer<typeof gradeSubmissionJobSchema>;
