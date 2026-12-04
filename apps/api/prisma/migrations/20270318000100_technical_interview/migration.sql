-- Modo de evaluación TECHNICAL_INTERVIEW (2/3). Solo agrega (compatible hacia atrás): columnas con
-- default en Job (las vacantes existentes quedan en CHALLENGE, sin cambios), una tabla nueva con
-- las preguntas congeladas por entrevista y CHECKs que repiten las reglas del contrato (Zod).

-- AlterTable
ALTER TABLE "Job" ADD COLUMN "evaluationMode" "EvaluationMode" NOT NULL DEFAULT 'CHALLENGE';
ALTER TABLE "Job" ADD COLUMN "technicalInterviewQuestions" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Job" ADD COLUMN "technicalInterviewWeights" JSONB NOT NULL DEFAULT '{"behavioral": 30, "technical": 70}';

-- CHECK: defensa en profundidad por si algo escribe fuera de la API.
ALTER TABLE "Job" ADD CONSTRAINT "Job_technicalInterview_json_check" CHECK (
  jsonb_typeof("technicalInterviewQuestions") = 'array'
  AND jsonb_array_length("technicalInterviewQuestions") <= 8
  AND octet_length("technicalInterviewQuestions"::text) <= 32768
  AND jsonb_typeof("technicalInterviewWeights") = 'object'
);
-- En TECHNICAL_INTERVIEW: entre 5 y 8 preguntas y sin preguntas técnicas cortas en la ronda
-- conductual (serían redundantes con la entrevista técnica).
ALTER TABLE "Job" ADD CONSTRAINT "Job_technicalInterview_mode_check" CHECK (
  "evaluationMode" <> 'TECHNICAL_INTERVIEW'
  OR (
    "technicalQuestions" = 0
    AND jsonb_array_length("technicalInterviewQuestions") BETWEEN 5 AND 8
  )
);

-- Los ajustes manuales del informe también pueden tocar la parte `technical`.
ALTER TABLE "ScoreOverride" DROP CONSTRAINT "ScoreOverride_target_check";
ALTER TABLE "ScoreOverride" ADD CONSTRAINT "ScoreOverride_target_check" CHECK (
  "target" IN ('behavioral', 'tests', 'review', 'defense', 'technical', 'verdict')
);

-- CreateTable: preguntas de la vacante congeladas para UNA entrevista al crear su ronda técnica
-- (lo que se preguntó y se califica, aunque la vacante cambie después).
CREATE TABLE "TechnicalQuestionSet" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "questions" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicalQuestionSet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TechnicalQuestionSet_interviewId_key" ON "TechnicalQuestionSet"("interviewId");
CREATE UNIQUE INDEX "TechnicalQuestionSet_organizationId_id_key" ON "TechnicalQuestionSet"("organizationId", "id");
CREATE UNIQUE INDEX "TechnicalQuestionSet_organizationId_interviewId_key" ON "TechnicalQuestionSet"("organizationId", "interviewId");
CREATE INDEX "TechnicalQuestionSet_organizationId_createdAt_idx" ON "TechnicalQuestionSet"("organizationId", "createdAt");

-- AddForeignKey (compuesta con organizationId: la base rechaza cruzar empresas)
ALTER TABLE "TechnicalQuestionSet" ADD CONSTRAINT "TechnicalQuestionSet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TechnicalQuestionSet" ADD CONSTRAINT "TechnicalQuestionSet_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TechnicalQuestionSet" ADD CONSTRAINT "TechnicalQuestionSet_json_check" CHECK (
  jsonb_typeof("questions") = 'array'
  AND jsonb_array_length("questions") BETWEEN 1 AND 8
  AND octet_length("questions"::text) <= 32768
);
