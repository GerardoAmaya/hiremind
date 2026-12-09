import { z } from 'zod';
import {
  evidenceSchema,
  personaPublicSchema,
  roundStatusSchema,
  transcriptSegmentSchema,
  voiceEndReasonSchema,
} from './behavioral.js';
import type { ChallengeTemplateKey } from './challenge.js';
import {
  DEFENSE_BANK_MAX_CANDIDATES,
  DEFENSE_EVIDENCE_MAX_ITEMS,
  DEFENSE_QUESTIONS,
  DEFENSE_SNAPSHOT_MAX_FILES,
  defenseEvidenceRefSchema,
  defenseFilePathSchema,
  defenseModeSchema,
  defenseQuestionIdSchema,
  type DefenseMode,
} from './defense-protocol.js';
import type { JobCategory } from './roles.js';
import { languageSchema } from './voice-protocol.js';

const count = z.number().int().nonnegative();
const lineNumber = z.number().int().positive();
const isoDate = z.iso.datetime();
const sha40 = z.string().regex(/^[0-9a-f]{40}$/);

/**
 * Contrato de F6 · Defensa con el jefe técnico (ver docs/plan.md "Defensa con el jefe técnico",
 * F6 y los roles por categoría en "Tipos de reto").
 *
 * Participantes: web (candidato y reclutador), apps/api, apps/voice (gateway) y la GitHub App.
 *
 * Flujo:
 * 1. Banco de preguntas. Con la calificación READY (F5) la entrevista pasa GRADING -> DEFENSE y la
 *    API crea un DefenseBank (PENDING) y encola `generate-defense-bank` (Cloud Tasks como los
 *    demás jobs). El job corre `defense-bank@1` con Claude (AiService: tope de gasto, cuota diaria
 *    por empresa, cortacircuitos y AiCall) sobre la calificación:
 *    - CODE/QA: comentarios del code review, criterios fallidos, señales estáticas y el diff.
 *    - DELIVERABLE (PRODUCT, HR): resultado de la rúbrica y el texto de la entrega por secciones.
 *    - CASE (ACCOUNTING, AUDIT): puntaje de la clave y las respuestas por secciones.
 *    La IA propone hasta DEFENSE_BANK_MAX_CANDIDATES preguntas (ids q1..q8), cada una con tipo
 *    (`decision`, `scenario`, `missing`), un ancla, puntos clave esperados y hasta 2 repreguntas.
 * 2. Regla anti-alucinación de las anclas:
 *    - code: la API baja de la GitHub App los archivos citados en el SHA entregado (topes
 *      DEFENSE_SNAPSHOT_*), y el ancla vale solo si el rango existe en el archivo (máx.
 *      DEFENSE_ANCHOR_MAX_LINES líneas) y la cita aparece dentro de ese rango.
 *    - evidence: la sección `ref` existe en la entrega y la cita aparece textual en ella.
 *    Lo que no se verifica se descarta con su motivo. De las verificadas el sistema elige 3: una
 *    de decisión, una de escenario y una de lo que falta (si falta un tipo, completa con las
 *    demás en orden). Sin 3 anclas verificadas el banco queda UNAVAILABLE (`not_enough_questions`).
 *    Los archivos de las preguntas verificadas se guardan en R2 (snapshot): es lo que muestra el
 *    editor. Se guardan la versión del prompt, el proveedor, el modelo y las AiCall.
 * 3. Si el banco no se puede generar (tope de gasto, cuota, IA caída, salida inválida tras los
 *    reintentos) queda UNAVAILABLE con `failureReason` (código controlado): la defensa no está
 *    disponible para el candidato. El reclutador puede regenerarlo (rate limit, solo antes de que
 *    empiece la sesión).
 * 4. Sesión de voz (como la conductual, F3): el candidato pide un ticket, la web abre el gateway
 *    con `start {ticket}` y el canje (misma ruta interna de F3) devuelve el prompt
 *    `defense-interviewer@2` ya armado, `roundType: 'DEFENSE'` y `defense` (lista blanca: ids,
 *    anclas, archivos y referencias). Unos DEFENSE_TARGET_MINUTES minutos, tope duro
 *    DEFENSE_MAX_SECONDS, hasta DEFENSE_MAX_RECONNECTS reconexiones; grabación, transcripción,
 *    latencias y barrido de sesiones colgadas iguales que en F3; el consentimiento ya se dio.
 * 5. Persona del entrevistador por categoría (`defensePersonaKindFor`): ENGINEERING y QA = jefe
 *    técnico (`tech_lead`), ACCOUNTING = CFO, AUDIT = dueño del control o CFO (`control_owner`),
 *    PRODUCT = el stakeholder del caso, HR = la contraparte de un role-play difícil.
 *    Reglas: las 3 preguntas, una a la vez, máximo 2 repreguntas cada una; nunca dice si una
 *    respuesta es correcta ni da pistas; un "no sé" honesto está bien; si la vacante permitía IA
 *    (Job.aiAllowed), pregunta cómo la usó; cierra a tiempo y llama a `end_interview`.
 * 6. Resaltado en vivo: Gemini Live tiene `show_code({questionId, path, startLine, endLine})`
 *    (code) o `show_evidence({questionId, ref})` (evidence). El entrevistador la llama justo antes
 *    de hablar de ese código. El gateway valida los argumentos (showCodeArgsSchema /
 *    showEvidenceArgsSchema) y la lista blanca: la pregunta existe; la ruta está en el snapshot;
 *    si es la ruta del ancla de esa pregunta, el rango está dentro del ancla; si es otro archivo
 *    del snapshot, dentro de sus líneas; la ref es la del ancla de la pregunta o una sección de la
 *    entrega. Si no pasa, responde un error al modelo y NO relaya nada. Si pasa, manda al
 *    navegador `show_code` / `show_evidence` (ver serverMessageSchema) y lo guarda en la línea de
 *    tiempo, que reporta en `complete.highlights` (la API la revalida contra el banco).
 * 7. Al cerrarse la ronda (end_interview, "Terminar", tope de tiempo o sin reconexiones) la
 *    entrevista pasa DEFENSE -> EVALUATING y se encola `evaluate-defense-round`: `defense-eval@1`
 *    con Claude (otro modelo que el entrevistador de Gemini Live). Por pregunta: puntos clave
 *    cubiertos, comprensión, comunicación técnica y coherencia con su código o entrega, cada uno
 *    con citas textuales del candidato (índice de segmento). La API verifica cada cita como en la
 *    evaluación conductual, descarta las que no aparecen y le agrega el `startMs` del segmento.
 *    Un "no sé" honesto puntúa mejor que inventar. Se guarda como la Evaluation de la ronda
 *    DEFENSE (con la versión del prompt) y la ronda queda EVALUATED con `defenseScore`. La
 *    entrevista sigue en EVALUATING: el informe y el veredicto son F7.
 *
 * Rutas del candidato (cookie hm_cs, prefijo /v1). Nunca exponen el banco ni los puntos clave:
 * - GET  /v1/candidate/defense                    -> 200 defenseCandidateStatus
 * - POST /v1/candidate/rounds/defense/ticket      -> 200 voiceTicketResponse (behavioral.ts)
 *     409 conflict si la entrevista no está en DEFENSE, el banco no está READY, la ronda ya cerró
 *     o no quedan reconexiones. 429 quota_exceeded si la empresa agotó sus minutos de voz del día
 *     (compartidos con la ronda conductual). Rate limit `voiceTicket`.
 * - GET  /v1/candidate/defense/snapshot           -> 200 defenseSnapshot (Cache-Control: no-store)
 *     Solo durante la sesión de defensa del propio candidato: entrevista en DEFENSE, ronda
 *     IN_PROGRESS y una sesión de voz ACTIVE (ticket ya canjeado). Si no, 409. Solo lectura y
 *     acotado por DEFENSE_SNAPSHOT_*. Rate limit `defenseSnapshot`.
 *
 * Rutas del reclutador (cookie hm_at, OWNER o RECRUITER; anti-BOLA por :orgId y por fila):
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/defense/bank             -> 200 defenseBankView | 404
 *     Preguntas elegidas, alternas y descartadas (con motivo), puntos clave, repreguntas y anclas.
 * - POST /v1/orgs/:orgId/interviews/:interviewId/defense/bank/regenerate  -> 202 defenseBankView
 *     Solo con la entrevista en DEFENSE y antes de que empiece la sesión (ronda inexistente o
 *     PENDING sin sesiones); si no, 409. Rate limit `defenseBankRegenerate` (por empresa).
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/defense                  -> 200 defenseRoundDetail | 404
 *     Sesiones, transcripción, línea de tiempo de resaltados y evaluación verificada.
 * - GET  /v1/orgs/:orgId/interviews/:interviewId/defense/recording        -> 200 signedUrl (5 min) | 404
 *
 * Rutas internas:
 * - POST /internal/v1/voice/redeem y /internal/v1/voice/sessions/:id/complete (F3, firma HMAC).
 * - POST /internal/v1/jobs/generate-defense-bank   body generateDefenseBankJob -> 204 (idempotente)
 * - POST /internal/v1/jobs/evaluate-defense-round  body evaluateRoundJob (behavioral.ts) -> 204
 *
 * Gateway de voz -> navegador (además de los mensajes de F3, ver voice-protocol.ts):
 * - { type: 'show_code', questionId, path, startLine, endLine, atMs }   (modo code)
 * - { type: 'show_evidence', questionId, ref, atMs }                    (modo evidence)
 *   `atMs` = ms desde el inicio de la sesión (mismo reloj que los subtítulos). La web resalta las
 *   líneas en el editor (solo lectura) con el archivo de GET /v1/candidate/defense/snapshot.
 *
 * Demo local: DEFENSE_AI_SOURCE=fixture (prohibido en producción) arma bancos y evaluaciones
 * deterministas desde la calificación y la transcripción, sin gastar IA.
 */

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

/** Duración objetivo de la defensa. */
export const DEFENSE_TARGET_MINUTES = 12;
/** Tope duro: al llegar aquí el gateway corta con `time_limit`. */
export const DEFENSE_MAX_SECONDS = 15 * 60;
/** Reconexiones permitidas por ronda de defensa. */
export const DEFENSE_MAX_RECONNECTS = 2;
/** Repreguntas máximas por pregunta. */
export const DEFENSE_MAX_FOLLOW_UPS = 2;
/** Puntos clave máximos por pregunta. */
export const DEFENSE_MAX_KEY_POINTS = 5;
/** Intentos de generación del banco (el primero más las regeneraciones del reclutador). */
export const DEFENSE_BANK_MAX_ATTEMPTS = 5;

// ---------------------------------------------------------------------------------------------
// Tipos, personas y estados
// ---------------------------------------------------------------------------------------------

/** decision = por qué lo hizo así; scenario = qué pasaría si...; missing = lo que falta. */
export const defenseQuestionKindSchema = z.enum(['decision', 'scenario', 'missing']);
export type DefenseQuestionKind = z.infer<typeof defenseQuestionKindSchema>;

export const defensePersonaKindSchema = z.enum([
  'tech_lead',
  'cfo',
  'control_owner',
  'stakeholder',
  'hr_counterpart',
]);
export type DefensePersonaKind = z.infer<typeof defensePersonaKindSchema>;

/** Persona del entrevistador de la defensa por categoría del puesto. */
export function defensePersonaKindFor(category: JobCategory): DefensePersonaKind {
  switch (category) {
    case 'ENGINEERING':
    case 'QA':
      return 'tech_lead';
    case 'ACCOUNTING':
      return 'cfo';
    case 'AUDIT':
      return 'control_owner';
    case 'PRODUCT':
      return 'stakeholder';
    case 'HR':
      return 'hr_counterpart';
  }
}

/** Modo de la defensa por plantilla del reto. */
export function defenseModeForTemplate(template: ChallengeTemplateKey): DefenseMode {
  return template === 'API' || template === 'FULLSTACK' || template === 'QA' ? 'code' : 'evidence';
}

/** PENDING (creado) -> GENERATING -> READY | UNAVAILABLE; regenerar vuelve a PENDING. */
export const defenseBankStatusSchema = z.enum(['PENDING', 'GENERATING', 'READY', 'UNAVAILABLE']);
export type DefenseBankStatus = z.infer<typeof defenseBankStatusSchema>;

/** selected = una de las 3 de la llamada; alternate = verificada pero no elegida. */
export const defenseQuestionStatusSchema = z.enum(['selected', 'alternate', 'discarded']);
export type DefenseQuestionStatus = z.infer<typeof defenseQuestionStatusSchema>;

export const defenseDiscardReasonSchema = z.enum([
  'file_not_found', // el archivo no existe en el SHA entregado o superó los topes
  'range_not_found', // el rango no existe en el archivo o es demasiado largo
  'quote_not_found', // la cita no aparece dentro del rango o de la sección
  'section_not_found', // la referencia no es una sección de la entrega
  'duplicate', // misma ancla y tipo que otra pregunta ya aceptada
]);
export type DefenseDiscardReason = z.infer<typeof defenseDiscardReasonSchema>;

// ---------------------------------------------------------------------------------------------
// Salida de la IA: defense-bank@1 (validada con Zod; luego la API verifica cada ancla)
// ---------------------------------------------------------------------------------------------

export const defenseBankOutputSchema = z.object({
  questions: z
    .array(
      z.object({
        kind: defenseQuestionKindSchema,
        question: z.string().min(10).max(400),
        anchor: z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('code'),
            path: defenseFilePathSchema,
            startLine: lineNumber,
            endLine: lineNumber,
            /** Fragmento textual de una de esas líneas. */
            quote: z.string().min(3).max(300),
          }),
          z.object({
            kind: z.literal('evidence'),
            ref: defenseEvidenceRefSchema,
            /** Fragmento textual de esa sección de la entrega. */
            quote: z.string().min(3).max(400),
          }),
        ]),
        keyPoints: z.array(z.string().min(3).max(300)).min(1).max(5),
        followUps: z.array(z.string().min(5).max(300)).max(2),
        /** Por qué vale la pena preguntarlo (para el reclutador; nunca se le dice al candidato). */
        rationale: z.string().min(10).max(600),
      }),
    )
    .min(DEFENSE_QUESTIONS)
    .max(DEFENSE_BANK_MAX_CANDIDATES),
});
export type DefenseBankOutput = z.infer<typeof defenseBankOutputSchema>;

// ---------------------------------------------------------------------------------------------
// Vista del reclutador: banco (GET .../defense/bank)
// ---------------------------------------------------------------------------------------------

export const defenseAnchorViewSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('code'),
    path: defenseFilePathSchema,
    startLine: lineNumber,
    endLine: lineNumber,
    /** Cita que dio el modelo. */
    quote: z.string(),
    /** Líneas reales del snapshot (vacío si el ancla se descartó). */
    excerpt: z.string(),
  }),
  z.object({
    kind: z.literal('evidence'),
    ref: defenseEvidenceRefSchema,
    /** Título de la sección (vacío si el ancla se descartó). */
    label: z.string(),
    quote: z.string(),
    excerpt: z.string(),
  }),
]);
export type DefenseAnchorView = z.infer<typeof defenseAnchorViewSchema>;

export const defenseQuestionSchema = z.object({
  id: defenseQuestionIdSchema,
  kind: defenseQuestionKindSchema,
  question: z.string(),
  rationale: z.string(),
  keyPoints: z.array(z.string()),
  followUps: z.array(z.string()),
  anchor: defenseAnchorViewSchema,
  status: defenseQuestionStatusSchema,
  discardReason: defenseDiscardReasonSchema.nullable(),
  /** 1..3 en las elegidas (orden de la llamada); null en las demás. */
  order: z.number().int().min(1).max(DEFENSE_QUESTIONS).nullable(),
});
export type DefenseQuestion = z.infer<typeof defenseQuestionSchema>;

export const defenseSnapshotFileMetaSchema = z.object({
  path: defenseFilePathSchema,
  bytes: count,
  lines: count,
  /** true si el archivo superó DEFENSE_SNAPSHOT_FILE_MAX_BYTES y se recortó. */
  truncated: z.boolean(),
});
export type DefenseSnapshotFileMeta = z.infer<typeof defenseSnapshotFileMetaSchema>;

export const defenseBankViewSchema = z.object({
  id: z.uuid(),
  interviewId: z.uuid(),
  status: defenseBankStatusSchema,
  mode: defenseModeSchema,
  personaKind: defensePersonaKindSchema,
  /** Intento vigente (1 = el automático; cada regeneración suma uno). */
  attempt: z.number().int().positive(),
  questions: z.array(defenseQuestionSchema),
  /** Snapshot de código (modo code): SHA entregado y archivos guardados en R2. */
  snapshot: z.object({ sha: sha40.nullable(), files: z.array(defenseSnapshotFileMetaSchema) }),
  promptRef: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  aiCallIds: z.array(z.uuid()),
  /** Preguntas descartadas por anclas no verificables. */
  discarded: count,
  /** Código controlado (budget_exceeded, quota_exceeded, provider_unavailable, invalid_output, not_enough_questions...). */
  failureReason: z.string().nullable(),
  /** El reclutador puede regenerarlo ahora (sesión sin empezar y entrevista en DEFENSE). */
  canRegenerate: z.boolean(),
  generatedAt: isoDate.nullable(),
  updatedAt: isoDate,
});
export type DefenseBankView = z.infer<typeof defenseBankViewSchema>;

// ---------------------------------------------------------------------------------------------
// Candidato
// ---------------------------------------------------------------------------------------------

/**
 * Estado de la defensa para el candidato (nunca el banco):
 * - NOT_READY: la entrevista todavía no llega a DEFENSE.
 * - PREPARING: se está armando el banco de preguntas.
 * - READY: puede empezar (pedir el ticket).
 * - IN_PROGRESS: la ronda empezó (puede reconectar si `reconnectsLeft > 0`).
 * - COMPLETED: la ronda terminó (o la entrevista ya pasó la defensa).
 * - UNAVAILABLE: no se pudo preparar la defensa; la empresa lo resolverá.
 */
export const defenseCandidateStateSchema = z.enum([
  'NOT_READY',
  'PREPARING',
  'READY',
  'IN_PROGRESS',
  'COMPLETED',
  'UNAVAILABLE',
]);
export type DefenseCandidateState = z.infer<typeof defenseCandidateStateSchema>;

export const defenseCandidateStatusSchema = z.object({
  state: defenseCandidateStateSchema,
  /** null mientras la entrevista no tenga reto (no debería pasar en DEFENSE). */
  mode: defenseModeSchema.nullable(),
  persona: personaPublicSchema,
  personaKind: defensePersonaKindSchema,
  targetMinutes: z.number().int().positive(),
  maxSeconds: z.number().int().positive(),
  roundStatus: roundStatusSchema.nullable(),
  reconnectsLeft: count,
});
export type DefenseCandidateStatus = z.infer<typeof defenseCandidateStatusSchema>;

/** Snapshot que ve el editor (solo lectura). Code: archivos; evidence: secciones de su entrega. */
export const defenseSnapshotSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('code'),
    sha: sha40.nullable(),
    files: z
      .array(
        z.object({
          path: defenseFilePathSchema,
          content: z.string(),
          lines: count,
          truncated: z.boolean(),
        }),
      )
      .max(DEFENSE_SNAPSHOT_MAX_FILES),
  }),
  z.object({
    mode: z.literal('evidence'),
    items: z
      .array(z.object({ ref: defenseEvidenceRefSchema, label: z.string(), text: z.string() }))
      .max(DEFENSE_EVIDENCE_MAX_ITEMS),
  }),
]);
export type DefenseSnapshot = z.infer<typeof defenseSnapshotSchema>;

// ---------------------------------------------------------------------------------------------
// Evaluación: defense-eval@1 (salida de la IA, validada con Zod y verificada contra la transcripción)
// ---------------------------------------------------------------------------------------------

/** Evidencia verificada: la cita del modelo más el inicio (ms de la ronda) de su segmento. */
export const verifiedDefenseEvidenceSchema = evidenceSchema.extend({
  startMs: z.number().int().nonnegative(),
});
export type VerifiedDefenseEvidence = z.infer<typeof verifiedDefenseEvidenceSchema>;

function defenseEvaluationShape<E extends z.ZodType>(evidence: E) {
  /** 1 (débil) a 5 (excelente); null si no hay evidencia suficiente. */
  const dimension = z.object({
    score: z.number().int().min(1).max(5).nullable(),
    rationale: z.string().min(1).max(800),
    evidence: z.array(evidence).max(3),
  });
  return z.object({
    questions: z
      .array(
        z.object({
          questionId: defenseQuestionIdSchema,
          /** false si la pregunta no llegó a hacerse (tiempo, corte). */
          asked: z.boolean(),
          /** El candidato reconoció con honestidad que no sabía (no se castiga como inventar). */
          honestUnknown: z.boolean(),
          keyPoints: z
            .array(
              z.object({
                /** Índice (0..n-1) del punto clave esperado de la pregunta. */
                index: z.number().int().min(0).max(4),
                covered: z.boolean(),
                evidence: z.array(evidence).max(2),
              }),
            )
            .max(5),
          understanding: dimension,
          communication: dimension,
          /** Coherencia de lo que dice con su propio código o entrega. */
          coherence: dimension,
          summary: z.string().min(1).max(800),
        }),
      )
      .min(1)
      .max(DEFENSE_QUESTIONS),
    /** Solo si la vacante permitía IA y el entrevistador preguntó cómo la usó. */
    aiUsage: z
      .object({
        summary: z.string().min(1).max(600),
        evidence: z.array(evidence).max(2),
      })
      .optional(),
    strengths: z.array(z.string().min(1).max(300)).max(5),
    concerns: z.array(z.string().min(1).max(300)).max(5),
    summary: z.string().min(1).max(1200),
    recommendation: z.enum(['strong_yes', 'yes', 'mixed', 'no']),
  });
}

/** Lo que devuelve el modelo (`defense-eval@1`). */
export const defenseEvaluationSchema = defenseEvaluationShape(evidenceSchema);
export type DefenseEvaluation = z.infer<typeof defenseEvaluationSchema>;
/** Lo que se guarda y se muestra: solo evidencia verificada, con su `startMs`. */
export const defenseEvaluationResultSchema = defenseEvaluationShape(verifiedDefenseEvidenceSchema);
export type DefenseEvaluationResult = z.infer<typeof defenseEvaluationResultSchema>;

/**
 * Puntaje 0-100 de la defensa. Por pregunta hecha: promedio de las partes disponibles
 * (cobertura de puntos clave en %, y comprensión, comunicación y coherencia de 1-5, leídas sobre 5: 4 de 5 = 80).
 * El total es el promedio de las preguntas con alguna parte. null si no hay ninguna.
 */
export function defenseScore(
  evaluation: Pick<DefenseEvaluation | DefenseEvaluationResult, 'questions'>,
): number | null {
  const perQuestion: number[] = [];
  for (const q of evaluation.questions) {
    if (!q.asked) continue;
    const parts: number[] = [];
    if (q.keyPoints.length > 0) {
      parts.push((q.keyPoints.filter((k) => k.covered).length / q.keyPoints.length) * 100);
    }
    for (const d of [q.understanding, q.communication, q.coherence]) {
      // Lectura directa sobre 5 (4 de 5 = 80), igual que la ronda conductual.
      if (d.score !== null) parts.push((d.score / 5) * 100);
    }
    if (parts.length > 0) perQuestion.push(parts.reduce((a, b) => a + b, 0) / parts.length);
  }
  if (perQuestion.length === 0) return null;
  return Math.round(perQuestion.reduce((a, b) => a + b, 0) / perQuestion.length);
}

// ---------------------------------------------------------------------------------------------
// Vista del reclutador: ronda (GET .../defense)
// ---------------------------------------------------------------------------------------------

/** Resaltado de la línea de tiempo; `atMs` relativo a la RONDA (las sesiones se encadenan). */
export const defenseHighlightSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('code'),
    seq: count,
    questionId: defenseQuestionIdSchema,
    path: defenseFilePathSchema,
    startLine: lineNumber,
    endLine: lineNumber,
    atMs: count,
  }),
  z.object({
    kind: z.literal('evidence'),
    seq: count,
    questionId: defenseQuestionIdSchema,
    ref: defenseEvidenceRefSchema,
    atMs: count,
  }),
]);
export type DefenseHighlight = z.infer<typeof defenseHighlightSchema>;

export const defenseRoundDetailSchema = z.object({
  roundId: z.uuid(),
  status: roundStatusSchema,
  startedAt: isoDate.nullable(),
  endedAt: isoDate.nullable(),
  durationMs: count,
  persona: personaPublicSchema,
  personaKind: defensePersonaKindSchema,
  mode: defenseModeSchema,
  language: languageSchema,
  sessions: z.array(
    z.object({
      id: z.uuid(),
      endReason: voiceEndReasonSchema.nullable(),
      durationMs: count,
      latencyP50Ms: z.number().int().nullable(),
      latencyP95Ms: z.number().int().nullable(),
    }),
  ),
  hasRecording: z.boolean(),
  transcript: z.array(transcriptSegmentSchema),
  /** Las 3 preguntas de la llamada (leyenda de la línea de tiempo). */
  questions: z.array(
    z.object({
      id: defenseQuestionIdSchema,
      order: z.number().int().min(1).max(DEFENSE_QUESTIONS),
      kind: defenseQuestionKindSchema,
      question: z.string(),
    }),
  ),
  highlights: z.array(defenseHighlightSchema),
  /** 0 a 100 (defenseScore); null mientras no haya evaluación o sin evidencia. */
  score: z.number().min(0).max(100).nullable(),
  evaluation: z
    .object({
      result: defenseEvaluationResultSchema,
      provider: z.string(),
      model: z.string(),
      promptRef: z.string(),
      /** Versión del prompt con el que se armó el banco evaluado. */
      bankPromptRef: z.string().nullable(),
      /** Citas descartadas por no aparecer en la transcripción (transparencia). */
      discardedEvidence: count,
      createdAt: isoDate,
    })
    .nullable(),
});
export type DefenseRoundDetail = z.infer<typeof defenseRoundDetailSchema>;

// ---------------------------------------------------------------------------------------------
// Job
// ---------------------------------------------------------------------------------------------

export const generateDefenseBankJobSchema = z.strictObject({
  organizationId: z.uuid(),
  bankId: z.uuid(),
  /** Intento vigente del banco: una tarea de un intento anterior no hace nada. */
  attempt: z.number().int().positive(),
});
export type GenerateDefenseBankJob = z.infer<typeof generateDefenseBankJobSchema>;
