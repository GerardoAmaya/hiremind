-- RLS de las tablas de F2 (mismo modelo que identity_rls): la app (`hiremind_app`) solo ve filas de la
-- empresa fijada en la transacción; FORCE hace que la política aplique también al dueño de las tablas.

-- Bandera de transacción para UNA consulta agregada: el gasto global de IA del mes (tope de la app).
CREATE OR REPLACE FUNCTION app.ai_budget_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.ai_budget_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.ai_budget_scan() TO hiremind_app;

-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
-- AiCall es un registro solo de agregar, como AuditLog.
REVOKE UPDATE, DELETE ON "AiCall" FROM hiremind_app;

-- Personas globales de base: entrevistadora conductual (RR. HH.) y tech lead de la defensa,
-- en español e inglés. Ids fijos para que la semilla sea idempotente. Sin avatar (modo 2D) por ahora.
-- Va ANTES de activar RLS: con FORCE, un dueño sin BYPASSRLS (Neon) no podría insertar filas globales.
INSERT INTO "Persona" ("id", "organizationId", "name", "role", "language", "voice", "personality", "avatarUrl", "createdAt", "updatedAt")
VALUES
  ('00000000-0000-7000-8000-00000000f201', NULL, 'Lucía', 'BEHAVIORAL', 'es', 'Kore',
   'Entrevistadora de Recursos Humanos cálida y profesional. Hace preguntas conductuales con el método STAR, escucha con atención y repregunta para obtener ejemplos concretos.',
   NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('00000000-0000-7000-8000-00000000f202', NULL, 'Lucía', 'BEHAVIORAL', 'en', 'Kore',
   'Warm and professional HR interviewer. Asks behavioral questions using the STAR method, listens carefully and follows up to get concrete examples.',
   NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('00000000-0000-7000-8000-00000000f203', NULL, 'Diego', 'DEFENSE', 'es', 'Charon',
   'Tech lead directo y curioso. Pregunta sobre decisiones de diseño, trade-offs y casos borde del código del candidato, siempre con respeto.',
   NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('00000000-0000-7000-8000-00000000f204', NULL, 'Diego', 'DEFENSE', 'en', 'Charon',
   'Direct and curious tech lead. Asks about design decisions, trade-offs and edge cases in the candidate''s code, always respectfully.',
   NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "Persona" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Persona" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Job" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Candidate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Candidate" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Interview" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Interview" FORCE ROW LEVEL SECURITY;
ALTER TABLE "AiCall" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiCall" FORCE ROW LEVEL SECURITY;

-- Personas: las globales (organizationId NULL) las leen todas las empresas; nadie las escribe
-- desde la app (NULL nunca es igual a la empresa del contexto). Las propias, solo su empresa.
CREATE POLICY persona_read ON "Persona" FOR SELECT
  USING ("organizationId" IS NULL OR "organizationId" = app.current_org_id());
CREATE POLICY persona_insert ON "Persona" FOR INSERT
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY persona_update ON "Persona" FOR UPDATE
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY persona_delete ON "Persona" FOR DELETE
  USING ("organizationId" = app.current_org_id());

CREATE POLICY job_isolation ON "Job"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY candidate_isolation ON "Candidate"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

-- Entrevistas: las de la empresa actual o la búsqueda exacta por el SHA-256 del magic link
-- (canje del link por la sesión del candidato, antes de conocer la empresa).
CREATE POLICY interview_isolation ON "Interview"
  USING ("organizationId" = app.current_org_id() OR "magicLinkHash" = app.lookup_hash())
  WITH CHECK ("organizationId" = app.current_org_id());

-- AiCall: lectura de la empresa actual; la suma del gasto global solo con la bandera de arriba.
-- Inserción: de la empresa del contexto, o sin empresa (llamadas globales) cuando no hay contexto.
CREATE POLICY ai_call_read ON "AiCall" FOR SELECT
  USING ("organizationId" = app.current_org_id() OR app.ai_budget_scan());
CREATE POLICY ai_call_insert ON "AiCall" FOR INSERT
  WITH CHECK ("organizationId" IS NOT DISTINCT FROM app.current_org_id());
