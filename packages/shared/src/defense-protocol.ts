import { z } from 'zod';

/**
 * F6 · Primitivas de la defensa por voz compartidas por la API, el gateway de voz y la web.
 * Vive aparte (solo depende de zod) porque voice-protocol.ts y behavioral.ts las usan y
 * defense.ts depende de ellas: así no hay importaciones circulares. El flujo completo y las rutas
 * están documentados en defense.ts.
 */

/** Nombres exactos de las funciones que el entrevistador de la defensa puede llamar. */
export const SHOW_CODE_TOOL = 'show_code';
export const SHOW_EVIDENCE_TOOL = 'show_evidence';

/** Preguntas que se hacen en la llamada (una de decisión, una de escenario y una de lo que falta). */
export const DEFENSE_QUESTIONS = 3;
/** Candidatas que puede proponer la IA al armar el banco (ids q1..q8). */
export const DEFENSE_BANK_MAX_CANDIDATES = 8;
/** Líneas máximas de un ancla de código y de un resaltado. */
export const DEFENSE_ANCHOR_MAX_LINES = 40;
/** Archivos máximos del snapshot de código (CODE/QA) y topes de tamaño. */
export const DEFENSE_SNAPSHOT_MAX_FILES = 8;
export const DEFENSE_SNAPSHOT_FILE_MAX_BYTES = 64 * 1024;
export const DEFENSE_SNAPSHOT_MAX_TOTAL_BYTES = 256 * 1024;
/** Secciones máximas de la entrega (DELIVERABLE/CASE) que se pueden citar o resaltar. */
export const DEFENSE_EVIDENCE_MAX_ITEMS = 40;
/** Resaltados máximos que el gateway reporta por sesión (los demás se ignoran). */
export const DEFENSE_HIGHLIGHTS_MAX = 200;

/**
 * Modo de la defensa según el tipo de reto:
 * - code: CODE y QA (API, FULLSTACK, QA). El editor muestra archivos del repo en el SHA entregado.
 * - evidence: DELIVERABLE y CASE (PRODUCT, HR, ACCOUNTING, AUDIT). Se muestran secciones de la entrega.
 */
export const defenseModeSchema = z.enum(['code', 'evidence']);
export type DefenseMode = z.infer<typeof defenseModeSchema>;

/** Id estable de una pregunta del banco. */
export const defenseQuestionIdSchema = z.string().regex(/^q[1-8]$/);

/**
 * Ruta de un archivo del snapshot: relativa, segmentos simples `[A-Za-z0-9._-]`, sin `..`.
 * Es más estricta que repoFilePathSchema: es la misma regla que la GitHub App acepta.
 */
export const defenseFilePathSchema = z
  .string()
  .max(200)
  .regex(/^(?!.*\.\.)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/);

/** Referencia a una sección de la entrega (p. ej. `story-1`, `mvp`, `finding-2`, `ifrs-note`). */
export const defenseEvidenceRefSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);

const lineNumber = z.number().int().positive().max(1_000_000);
const atMs = z
  .number()
  .int()
  .nonnegative()
  .max(24 * 60 * 60 * 1000);

const lineRange = (v: { startLine: number; endLine: number }) =>
  v.endLine >= v.startLine && v.endLine - v.startLine < DEFENSE_ANCHOR_MAX_LINES;
const rangeError = {
  error: `endLine must be >= startLine, at most ${String(DEFENSE_ANCHOR_MAX_LINES)} lines`,
};

/**
 * Argumentos de `show_code` tal como los manda el modelo. El gateway los valida con este esquema y
 * luego contra la lista blanca de la sesión (ver voiceRedeemDefenseSchema); nunca confía en ellos.
 */
export const showCodeArgsSchema = z
  .strictObject({
    questionId: defenseQuestionIdSchema,
    path: defenseFilePathSchema,
    startLine: lineNumber,
    endLine: lineNumber,
  })
  .refine(lineRange, rangeError);
export type ShowCodeArgs = z.infer<typeof showCodeArgsSchema>;

/** Argumentos de `show_evidence` (DELIVERABLE/CASE). */
export const showEvidenceArgsSchema = z.strictObject({
  questionId: defenseQuestionIdSchema,
  ref: defenseEvidenceRefSchema,
});
export type ShowEvidenceArgs = z.infer<typeof showEvidenceArgsSchema>;

/**
 * Lista blanca de la sesión de defensa que la API le da al gateway en el canje del ticket
 * (`voiceRedeemResponse.defense`). Solo ids, rutas, rangos y referencias: nunca puntos clave ni
 * contenido de archivos.
 */
export const voiceRedeemDefenseSchema = z.object({
  mode: defenseModeSchema,
  questions: z
    .array(
      z.object({
        id: defenseQuestionIdSchema,
        anchor: z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('code'),
            path: defenseFilePathSchema,
            startLine: lineNumber,
            endLine: lineNumber,
          }),
          z.object({ kind: z.literal('evidence'), ref: defenseEvidenceRefSchema }),
        ]),
      }),
    )
    .min(1)
    .max(DEFENSE_QUESTIONS),
  /** Archivos del snapshot con su número de líneas (solo modo code). */
  files: z
    .array(z.object({ path: defenseFilePathSchema, lines: z.number().int().nonnegative() }))
    .max(DEFENSE_SNAPSHOT_MAX_FILES),
  /** Secciones de la entrega que se pueden resaltar (solo modo evidence). */
  refs: z.array(defenseEvidenceRefSchema).max(DEFENSE_EVIDENCE_MAX_ITEMS),
});
export type VoiceRedeemDefense = z.infer<typeof voiceRedeemDefenseSchema>;

/**
 * Resaltado que el gateway relayó al navegador y reporta en `complete` (línea de tiempo de la
 * repetición del reclutador). `atMs` es relativo al inicio de ESTA sesión de voz, como los
 * segmentos de la transcripción; la API lo guarda relativo a la ronda y lo vuelve a validar
 * contra el banco (defensa en profundidad).
 */
export const defenseHighlightInputSchema = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('code'),
      questionId: defenseQuestionIdSchema,
      path: defenseFilePathSchema,
      startLine: lineNumber,
      endLine: lineNumber,
      atMs,
    })
    .refine(lineRange, rangeError),
  z.strictObject({
    kind: z.literal('evidence'),
    questionId: defenseQuestionIdSchema,
    ref: defenseEvidenceRefSchema,
    atMs,
  }),
]);
export type DefenseHighlightInput = z.infer<typeof defenseHighlightInputSchema>;

/** Mensajes gateway -> navegador de la defensa (se suman a serverMessageSchema). */
export const showCodeMessageSchema = z.object({
  type: z.literal('show_code'),
  questionId: defenseQuestionIdSchema,
  path: defenseFilePathSchema,
  startLine: lineNumber,
  endLine: lineNumber,
  /** Milisegundos desde el inicio de esta sesión (el mismo reloj que los subtítulos). */
  atMs,
});
export const showEvidenceMessageSchema = z.object({
  type: z.literal('show_evidence'),
  questionId: defenseQuestionIdSchema,
  ref: defenseEvidenceRefSchema,
  atMs,
});
