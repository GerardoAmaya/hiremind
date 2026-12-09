-- Aviso al reclutador cuando el candidato termina la entrevista técnica por voz (antes solo avisaba
-- la ronda conductual). Solo agrega un valor al enum: compatible hacia atrás.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'TECHNICAL_COMPLETED';
