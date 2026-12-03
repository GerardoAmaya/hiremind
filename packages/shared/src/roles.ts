import { z } from 'zod';
import {
  bugReplacementSchema,
  challengeDetailSchema,
  contractEndpointSchema,
  gherkinCriterionSchema,
  generatedFileSchema,
  userStorySchema,
} from './challenge.js';

/**
 * Contrato de F4.5 · Puestos más allá del código (ver docs/plan.md "Tipos de reto").
 *
 * Categoría de puesto -> plantilla de reto -> tipo de reto:
 *   ENGINEERING -> API | FULLSTACK -> CODE        (F4)
 *   QA          -> QA              -> CODE        (repo con fallas sembradas; el candidato escribe tests)
 *   PRODUCT     -> PRODUCT         -> DELIVERABLE (entregable en la plataforma, sin GitHub)
 *   AUDIT, ACCOUNTING, HR          -> próximamente (CASE / DELIVERABLE); la API responde 422.
 *
 * QA (tipo CODE, plantilla QA):
 * - La IA genera la especificación (3 HUs + contrato), una app de referencia correcta, entre
 *   QA_MIN_BUGS y QA_MAX_BUGS fallas sembradas (cada una es un conjunto de reemplazos exactos sobre
 *   la referencia) y tests de referencia ocultos.
 * - Validación en el runner (purpose VALIDATE_QA): los tests de referencia pasan contra la app
 *   correcta y, para CADA falla aplicada sola, al menos un test falla. La app con todas las fallas
 *   juntas debe arrancar.
 * - El repo del candidato trae la app con TODAS las fallas y un arnés de tests vacío. Nunca ve la
 *   referencia, la lista de fallas ni los tests de referencia.
 * - Calificación (F5): los tests del candidato corren contra la referencia (los que fallan ahí son
 *   falsos positivos) y contra cada variante de una sola falla (falla detectada si un test que pasó
 *   en la referencia falla en la variante).
 *
 * PRODUCT (tipo DELIVERABLE, plantilla PRODUCT):
 * - La IA genera un caso de negocio (notas de clientes, métricas, backlog desordenado, restricciones),
 *   un stakeholder (para la defensa por voz de F6), una rúbrica con pesos y puntos clave esperados
 *   (ocultos al candidato; los usa el evaluador de F5).
 * - Validación solo semántica (sin runner): GENERATING -> READY_FOR_REVIEW.
 * - El candidato trabaja en un editor dentro de la plataforma con autoguardado. El reloj corre en
 *   el servidor desde "Iniciar"; después de deadlineAt la API rechaza guardar (409) y la tarea
 *   programada `close-challenge` entrega el último borrador guardado.
 *
 * Rutas nuevas del candidato (cookie hm_cs), solo para retos DELIVERABLE:
 * - GET  /v1/candidate/deliverable          -> 200 candidateDeliverable | 404
 * - POST /v1/candidate/deliverable/start    -> 200 candidateDeliverable (idempotente)
 * - PUT  /v1/candidate/deliverable/draft    body productDeliverableDraft -> 200 { savedAt }
 *     409 conflict si no inició o ya venció/entregó. Tamaño máximo DELIVERABLE_MAX_BYTES.
 * - POST /v1/candidate/deliverable/submit   body productDeliverable -> 200 candidateDeliverable
 * Los retos CODE (incluido QA) siguen usando /v1/candidate/challenge de F4.
 *
 * El reclutador usa las mismas rutas de F4 (/v1/orgs/:orgId/jobs/:jobId/challenge...); el detalle
 * trae `qa` o `product` según la plantilla (ver challengeDetailSchema).
 */

// ---------------------------------------------------------------------------------------------
// Categorías
// ---------------------------------------------------------------------------------------------

export const jobCategorySchema = z.enum([
  'ENGINEERING',
  'QA',
  'PRODUCT',
  'AUDIT',
  'ACCOUNTING',
  'HR',
]);
export type JobCategory = z.infer<typeof jobCategorySchema>;

/** Categorías que ya se pueden publicar. El resto se muestra como "próximamente". */
export const SUPPORTED_JOB_CATEGORIES: readonly JobCategory[] = ['ENGINEERING', 'QA', 'PRODUCT'];

/** Plantillas válidas por categoría (Job.template debe estar en esta lista). */
export const TEMPLATES_BY_CATEGORY = {
  ENGINEERING: ['API', 'FULLSTACK'],
  QA: ['QA'],
  PRODUCT: ['PRODUCT'],
  AUDIT: [],
  ACCOUNTING: [],
  HR: [],
} as const satisfies Record<JobCategory, readonly string[]>;

export function isTemplateAllowed(category: JobCategory, template: string): boolean {
  return (TEMPLATES_BY_CATEGORY[category] as readonly string[]).includes(template);
}

// ---------------------------------------------------------------------------------------------
// QA
// ---------------------------------------------------------------------------------------------

export const QA_MIN_BUGS = 4;
export const QA_MAX_BUGS = 8;

export const seededBugSchema = z.object({
  key: z.string().regex(/^BUG-\d{1,2}$/),
  title: z.string().min(3).max(120),
  /** Qué está mal y cómo se manifiesta (solo para el reclutador y el evaluador). */
  description: z.string().min(10).max(600),
  storyKey: z.string().regex(/^HU-[1-3]$/),
  criterionKey: z.string().regex(/^AC-\d{1,2}$/),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  replacements: z.array(bugReplacementSchema).min(1).max(4),
});
export type SeededBug = z.infer<typeof seededBugSchema>;

export const generatedQaChallengeSchema = z.object({
  title: z.string().min(3).max(120),
  businessContext: z.string().min(40).max(2000),
  stories: z.array(userStorySchema).length(3),
  contract: z.array(contractEndpointSchema).min(1).max(20),
  /** App correcta: archivos que se superponen a la plantilla QA (solo bajo `src/`). */
  referenceApp: z.array(generatedFileSchema).min(1).max(30),
  bugs: z.array(seededBugSchema).min(QA_MIN_BUGS).max(QA_MAX_BUGS),
  /** Tests de referencia ocultos (vitest + fetch a CHALLENGE_BASE_URL, nombres `[HU-n][AC-m]`). */
  referenceTests: z.array(generatedFileSchema).min(1).max(6),
});
export type GeneratedQaChallenge = z.infer<typeof generatedQaChallengeSchema>;

/** Vista del reclutador de un reto QA (la referencia y los tests nunca salen de la API). */
export const qaChallengeViewSchema = z.object({
  bugs: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      description: z.string(),
      storyKey: z.string(),
      criterionKey: z.string(),
      severity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
      /** ¿La validación comprobó que los tests de referencia la detectan? */
      detectedByReference: z.boolean().nullable(),
    }),
  ),
});

// ---------------------------------------------------------------------------------------------
// PRODUCT
// ---------------------------------------------------------------------------------------------

export const DELIVERABLE_MAX_BYTES = 64 * 1024;

export const stakeholderSchema = z.object({
  name: z.string().min(2).max(80),
  role: z.string().min(2).max(80),
  goals: z.array(z.string().min(3).max(200)).min(1).max(5),
  /** Cómo se comporta en la defensa por voz (exigente, escéptico, apurado...). */
  personality: z.string().min(10).max(400),
});

export const backlogItemSchema = z.object({
  id: z.string().regex(/^B-\d{1,2}$/),
  text: z.string().min(3).max(300),
  source: z.string().min(2).max(80),
});

export const rubricCriterionSchema = z.object({
  key: z.string().regex(/^R-\d$/),
  title: z.string().min(3).max(80),
  description: z.string().min(10).max(400),
  /** % del total; la suma de la rúbrica es 100. */
  weight: z.number().int().min(5).max(60),
  /** Descriptores de nivel 1 a 4. */
  levels: z.array(z.string().min(5).max(300)).length(4),
});

export const generatedProductCaseSchema = z.object({
  title: z.string().min(3).max(120),
  businessContext: z.string().min(80).max(3000),
  stakeholder: stakeholderSchema,
  customerNotes: z
    .array(z.object({ who: z.string().min(2).max(80), quote: z.string().min(10).max(500) }))
    .min(3)
    .max(10),
  metrics: z
    .array(
      z.object({
        name: z.string().min(2).max(80),
        value: z.string().min(1).max(60),
        note: z.string().max(200).optional(),
      }),
    )
    .min(2)
    .max(10),
  messyBacklog: z.array(backlogItemSchema).min(8).max(20),
  constraints: z.array(z.string().min(5).max(300)).min(1).max(6),
  /** Lo que el candidato debe entregar, en palabras del caso. */
  task: z.string().min(40).max(1500),
  rubric: z.array(rubricCriterionSchema).min(3).max(6),
  /** Puntos que una buena respuesta cubre (ocultos al candidato; los usa el evaluador). */
  expectedInsights: z.array(z.string().min(10).max(300)).min(3).max(10),
});
export type GeneratedProductCase = z.infer<typeof generatedProductCaseSchema>;

const deliverableStorySchema = z.object({
  title: z.string().trim().min(3).max(120),
  narrative: z.string().trim().min(10).max(600),
  criteria: z
    .array(gherkinCriterionSchema.omit({ key: true }))
    .min(1)
    .max(8),
  /** Ítems del backlog original que cubre (B-n). */
  backlogRefs: z.array(z.string().regex(/^B-\d{1,2}$/)).max(20),
  estimate: z.enum(['XS', 'S', 'M', 'L', 'XL']).optional(),
});

/** Entrega final: las historias van en orden de prioridad (la primera es la más importante). */
export const productDeliverableSchema = z
  .object({
    stories: z.array(deliverableStorySchema).min(3).max(15),
    mvp: z.string().trim().min(20).max(2000),
    prioritizationRationale: z.string().trim().min(50).max(4000),
    outOfScope: z.array(z.string().trim().min(3).max(300)).max(15),
    risks: z.array(z.string().trim().min(3).max(300)).max(10),
    questionsForStakeholder: z.array(z.string().trim().min(5).max(300)).max(10),
  })
  .strict();
export type ProductDeliverable = z.infer<typeof productDeliverableSchema>;

/** Borrador: misma forma pero todo opcional y sin mínimos (autoguardado de trabajo a medias). */
export const productDeliverableDraftSchema = z
  .object({
    stories: z
      .array(
        z.object({
          title: z.string().max(120),
          narrative: z.string().max(600),
          criteria: z
            .array(
              z.object({
                given: z.string().max(400),
                when: z.string().max(400),
                then: z.string().max(400),
              }),
            )
            .max(8),
          backlogRefs: z.array(z.string().regex(/^B-\d{1,2}$/)).max(20),
          estimate: z.enum(['XS', 'S', 'M', 'L', 'XL']).optional(),
        }),
      )
      .max(15),
    mvp: z.string().max(2000),
    prioritizationRationale: z.string().max(4000),
    outOfScope: z.array(z.string().max(300)).max(15),
    risks: z.array(z.string().max(300)).max(10),
    questionsForStakeholder: z.array(z.string().max(300)).max(10),
  })
  .partial()
  .strict();
export type ProductDeliverableDraft = z.infer<typeof productDeliverableDraftSchema>;

/** Vista del reclutador de un caso PRODUCT (incluye rúbrica y puntos clave). */
export const productCaseViewSchema = generatedProductCaseSchema;

/** Lo que ve el candidato: el caso sin rúbrica detallada ni puntos clave. */
export const candidateProductCaseSchema = generatedProductCaseSchema
  .omit({ expectedInsights: true, rubric: true })
  .extend({
    /** Solo títulos y pesos: el candidato sabe qué se evalúa, no la respuesta esperada. */
    rubric: z.array(z.object({ key: z.string(), title: z.string(), weight: z.number() })),
  });

export const candidateDeliverableSchema = z.object({
  status: z.enum(['LOCKED', 'READY', 'IN_PROGRESS', 'SUBMITTED']),
  language: z.enum(['es', 'en']),
  durationMinutes: z.number().int().positive(),
  /** Visible solo desde IN_PROGRESS (como las HUs de F4). */
  case: candidateProductCaseSchema.nullable(),
  draft: productDeliverableDraftSchema.nullable(),
  savedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  deadlineAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime().nullable(),
});
export type CandidateDeliverable = z.infer<typeof candidateDeliverableSchema>;

export const draftSavedResponseSchema = z.object({ savedAt: z.iso.datetime() });

/**
 * Detalle del reto para el reclutador (F4.5): el de F4 más la vista propia de cada plantilla.
 * `qa` solo para plantilla QA, `product` solo para PRODUCT; null en el resto.
 */
export const challengeDetailWithRolesSchema = challengeDetailSchema.extend({
  qa: qaChallengeViewSchema.nullable(),
  product: productCaseViewSchema.nullable(),
});
export type ChallengeDetailWithRoles = z.infer<typeof challengeDetailWithRolesSchema>;
