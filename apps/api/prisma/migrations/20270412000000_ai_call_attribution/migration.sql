-- Atribución del gasto de IA a una vacante y a una entrevista (panel de la plataforma).
-- Solo agrega: columnas nulas, sin llave foránea (el historial de gasto sobrevive al borrado de la
-- vacante o la entrevista) e índices para agrupar por mes.
ALTER TABLE "AiCall" ADD COLUMN "jobId" UUID;
ALTER TABLE "AiCall" ADD COLUMN "interviewId" UUID;

CREATE INDEX "AiCall_createdAt_jobId_idx" ON "AiCall"("createdAt", "jobId");
CREATE INDEX "AiCall_createdAt_interviewId_idx" ON "AiCall"("createdAt", "interviewId");
