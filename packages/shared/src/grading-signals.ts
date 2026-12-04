import { z } from 'zod';

/**
 * F5 · Señales estáticas de la corrida GRADE del runner (ver grading.ts para el flujo completo).
 * Vive aparte (solo depende de zod) porque challenge.ts la usa en runnerResultSchema.
 */

/** Ítems máximos por lista de señales estáticas. */
export const STATIC_SIGNALS_MAX_ITEMS = 50;
export const STATIC_SIGNALS_MAX_COMMITS = 100;

// ---------------------------------------------------------------------------------------------
// Runner: señales estáticas (GRADE de API, FULLSTACK y QA)
// ---------------------------------------------------------------------------------------------

/** Ruta relativa dentro del repo del candidato: sin `/` inicial, sin `..`, sin caracteres de control. */
export const repoFilePathSchema = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) =>
      !p.startsWith('/') &&
      !p.split('/').includes('..') &&
      // eslint-disable-next-line no-control-regex -- se rechazan justamente los de control
      !/[\u0000-\u001f\u007f]/.test(p),
    { error: 'invalid repo path' },
  );

export const signalStatusSchema = z.enum(['ok', 'skipped', 'error']);
export type SignalStatus = z.infer<typeof signalStatusSchema>;

const count = z.number().int().nonnegative();
const lineNumber = z.number().int().positive();
const sha40 = z.string().regex(/^[0-9a-f]{40}$/);

export const staticSignalsSchema = z
  .object({
    /** `tsc --noEmit` con el tsconfig del repo. */
    typescript: z
      .object({
        status: signalStatusSchema,
        errors: count,
        diagnostics: z
          .array(
            z.object({
              path: repoFilePathSchema,
              line: lineNumber,
              code: z.string().regex(/^TS\d{1,5}$/),
              message: z.string().max(300),
            }),
          )
          .max(STATIC_SIGNALS_MAX_ITEMS),
      })
      .optional(),
    /** ESLint con la config del repo si existe (`repo`), si no una por defecto del runner. */
    eslint: z
      .object({
        status: signalStatusSchema,
        config: z.enum(['repo', 'default']),
        errors: count,
        warnings: count,
        messages: z
          .array(
            z.object({
              path: repoFilePathSchema,
              line: lineNumber,
              ruleId: z.string().max(100).nullable(),
              severity: z.enum(['error', 'warning']),
              message: z.string().max(300),
            }),
          )
          .max(STATIC_SIGNALS_MAX_ITEMS),
      })
      .optional(),
    /** Tests propios del candidato (`npm test` del repo) y cobertura de líneas si se pudo medir. */
    candidateTests: z
      .object({
        status: signalStatusSchema,
        passed: count,
        failed: count,
        skipped: count,
        lineCoveragePct: z.number().min(0).max(100).nullable(),
      })
      .optional(),
    /** Escaneo de secretos: SOLO ruta, línea y regla; nunca el valor. */
    secrets: z
      .object({
        status: signalStatusSchema,
        total: count,
        hits: z
          .array(
            z.object({
              path: repoFilePathSchema,
              line: lineNumber,
              rule: z.string().min(1).max(100),
            }),
          )
          .max(STATIC_SIGNALS_MAX_ITEMS),
      })
      .optional(),
    /** `npm audit` sobre el lockfile del repo. */
    npmAudit: z
      .object({
        status: signalStatusSchema,
        critical: count,
        high: count,
        moderate: count,
        low: count,
      })
      .optional(),
    /** Historial de git en baseSha..sha (sin el commit de la plantilla), del más viejo al más nuevo. */
    commits: z
      .object({
        status: signalStatusSchema,
        total: count,
        items: z
          .array(
            z.object({
              sha: sha40,
              /** Primera línea del mensaje, recortada. */
              subject: z.string().max(200),
              /** Largo del cuerpo del mensaje (sin la primera línea). */
              bodyLength: count,
              additions: count,
              deletions: count,
              filesChanged: count,
              /** Fechas de git: las pone el candidato (falsificables); solo sirven como ritmo. */
              authoredAt: z.iso.datetime({ offset: true }),
              committedAt: z.iso.datetime({ offset: true }),
            }),
          )
          .max(STATIC_SIGNALS_MAX_COMMITS),
      })
      .optional(),
  })
  .strict();
export type StaticSignals = z.infer<typeof staticSignalsSchema>;
