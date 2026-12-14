-- Relleno de AiCall.interviewId / jobId desde el correlationId, solo donde se deduce con SQL puro:
--   grade:<gradeId>, technical-eval:<roundId>, defense-eval:<roundId>,
--   report:<reportId>:<intento>, feedback:<reportId>, defense-bank:<bankId>:<intento>.
-- El resto (CV, borrador de vacante, generadores de preguntas, generación de retos) queda nulo.
--
-- Seguro ante ids mal formados: cada conversión a uuid va dentro de un CASE protegido por una
-- expresión regular (el CASE garantiza el orden de evaluación). Idempotente: solo toca filas con
-- interviewId nulo, así que correrlo otra vez no cambia nada.
--
-- AiCall, Grade, Round, Report y DefenseBank tienen FORCE ROW LEVEL SECURITY y esta migración corre
-- sin empresa en contexto. Todo va en un solo bloque DO (atómico): si algo falla, también se
-- revierte el NO FORCE temporal y las políticas quedan como estaban.
DO $$
DECLARE
  uuid_re CONSTANT text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
BEGIN
  ALTER TABLE "AiCall" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Grade" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Round" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Report" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "DefenseBank" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Interview" NO FORCE ROW LEVEL SECURITY;

  -- Calificación: grade:<gradeId>
  UPDATE "AiCall" a SET "interviewId" = g."interviewId"
  FROM "Grade" g
  WHERE a."interviewId" IS NULL
    AND a."correlationId" ~ ('^grade:' || uuid_re || '$')
    AND g."id" = CASE WHEN a."correlationId" ~ ('^grade:' || uuid_re || '$')
      THEN substring(a."correlationId" from 7 for 36)::uuid END;

  -- Entrevista técnica y defensa: technical-eval:<roundId> / defense-eval:<roundId>
  UPDATE "AiCall" a SET "interviewId" = r."interviewId"
  FROM "Round" r
  WHERE a."interviewId" IS NULL
    AND a."correlationId" ~ ('^(technical-eval|defense-eval):' || uuid_re || '$')
    AND r."id" = CASE WHEN a."correlationId" ~ ('^(technical-eval|defense-eval):' || uuid_re || '$')
      THEN substring(a."correlationId" from '^[a-z-]+:(' || uuid_re || ')$')::uuid END;

  -- Informe: report:<reportId>:<intento> y feedback:<reportId>
  UPDATE "AiCall" a SET "interviewId" = p."interviewId"
  FROM "Report" p
  WHERE a."interviewId" IS NULL
    AND a."correlationId" ~ ('^(report|feedback):' || uuid_re || '(:[0-9]+)?$')
    AND p."id" = CASE WHEN a."correlationId" ~ ('^(report|feedback):' || uuid_re || '(:[0-9]+)?$')
      THEN substring(a."correlationId" from '^[a-z]+:(' || uuid_re || ')')::uuid END;

  -- Banco de preguntas de la defensa: defense-bank:<bankId>:<intento>
  UPDATE "AiCall" a SET "interviewId" = b."interviewId"
  FROM "DefenseBank" b
  WHERE a."interviewId" IS NULL
    AND a."correlationId" ~ ('^defense-bank:' || uuid_re || ':[0-9]+$')
    AND b."id" = CASE WHEN a."correlationId" ~ ('^defense-bank:' || uuid_re || ':[0-9]+$')
      THEN substring(a."correlationId" from 14 for 36)::uuid END;

  -- La vacante sale de la entrevista mientras todavía existe (después solo queda este rastro).
  UPDATE "AiCall" a SET "jobId" = i."jobId"
  FROM "Interview" i
  WHERE a."jobId" IS NULL AND a."interviewId" IS NOT NULL AND i."id" = a."interviewId";

  ALTER TABLE "AiCall" FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Grade" FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Round" FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Report" FORCE ROW LEVEL SECURITY;
  ALTER TABLE "DefenseBank" FORCE ROW LEVEL SECURITY;
  ALTER TABLE "Interview" FORCE ROW LEVEL SECURITY;
END
$$;
