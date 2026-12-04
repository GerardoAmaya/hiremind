-- Decisiones de contratación y archivo de candidatos. Solo agrega (compatible hacia atrás):
-- un enum nuevo, columnas con valor por defecto u opcionales y un índice. Las políticas RLS de
-- Interview y Candidate (por fila y organizationId) ya cubren las columnas nuevas.

-- CreateEnum
CREATE TYPE "HiringDecision" AS ENUM ('PENDING', 'ADVANCED', 'REJECTED', 'HIRED');

-- AlterTable
ALTER TABLE "Candidate" ADD COLUMN     "archivedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Interview" ADD COLUMN     "decidedAt" TIMESTAMPTZ(3),
ADD COLUMN     "decidedById" UUID,
ADD COLUMN     "decision" "HiringDecision" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "decisionReason" TEXT;

-- Motivo acotado (el mismo largo que valida el contrato) y coherente con la decisión: PENDING no
-- lleva motivo ni fecha; cualquier otra decisión lleva fecha.
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_decision_check"
  CHECK (("decisionReason" IS NULL OR char_length("decisionReason") <= 500)
    AND (("decision" = 'PENDING' AND "decisionReason" IS NULL AND "decidedAt" IS NULL)
      OR ("decision" <> 'PENDING' AND "decidedAt" IS NOT NULL)));

-- CreateIndex
CREATE INDEX "Interview_organizationId_decision_idx" ON "Interview"("organizationId", "decision");
