-- Gasto de IA por vacante y entrevista en el panel de la plataforma: tres columnas nuevas para
-- hiremind_platform y nada más. Sin nombres, correos ni ninguna columna de candidatos: la entrevista
-- se identifica solo por su id y su estado, y la vacante por su título.
GRANT SELECT ("jobId", "interviewId") ON "AiCall" TO hiremind_platform;
GRANT SELECT ("title") ON "Job" TO hiremind_platform;
GRANT SELECT ("jobId") ON "Interview" TO hiremind_platform;
