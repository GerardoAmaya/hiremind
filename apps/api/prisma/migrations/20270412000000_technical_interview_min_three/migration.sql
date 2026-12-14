-- La entrevista técnica por voz admite de 3 a 8 preguntas (antes de 5 a 8). Solo relaja el CHECK:
-- las vacantes existentes (5 a 8) siguen cumpliendo, así que es compatible hacia atrás.
ALTER TABLE "Job" DROP CONSTRAINT "Job_technicalInterview_mode_check";
ALTER TABLE "Job" ADD CONSTRAINT "Job_technicalInterview_mode_check" CHECK (
  "evaluationMode" <> 'TECHNICAL_INTERVIEW'
  OR (
    "technicalQuestions" = 0
    AND jsonb_array_length("technicalInterviewQuestions") BETWEEN 3 AND 8
  )
);
