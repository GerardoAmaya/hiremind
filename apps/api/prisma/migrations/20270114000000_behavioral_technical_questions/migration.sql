-- Preguntas técnicas cortas al final de la ronda conductual. Solo agrega (compatible hacia atrás):
-- columna con default y un CHECK que acota el valor a 0..3 (el contrato valida lo mismo con Zod).

-- AlterTable: las vacantes existentes quedan con 2, el valor por defecto del contrato.
ALTER TABLE "Job" ADD COLUMN "technicalQuestions" INTEGER NOT NULL DEFAULT 2;

-- CHECK: defensa en profundidad por si algo escribe fuera de la API.
ALTER TABLE "Job" ADD CONSTRAINT "Job_technicalQuestions_range"
  CHECK ("technicalQuestions" BETWEEN 0 AND 3);
