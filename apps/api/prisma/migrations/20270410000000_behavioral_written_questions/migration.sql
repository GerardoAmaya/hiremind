-- Preguntas técnicas cortas de la ronda conductual escritas por el reclutador (opcional).
-- Solo agrega (compatible hacia atrás): columna con default vacío y un CHECK de 0 a 3 elementos.
-- Las filas existentes quedan con la lista vacía (el entrevistador sigue inventando las preguntas).

-- AlterTable
ALTER TABLE "Job" ADD COLUMN "behavioralTechnicalQuestions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CHECK: defensa en profundidad por si algo escribe fuera de la API (el contrato valida con Zod).
ALTER TABLE "Job" ADD CONSTRAINT "Job_behavioralTechnicalQuestions_max"
  CHECK (cardinality("behavioralTechnicalQuestions") <= 3);
