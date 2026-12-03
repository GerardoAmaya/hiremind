-- RLS de las tablas de F4 (mismo modelo que behavioral_round_rls): la app (`hiremind_app`) solo
-- ve filas de la empresa fijada en la transacción; FORCE hace que la política aplique al dueño.

-- Búsqueda exacta por el nombre del repo antes de conocer la empresa: el webhook de GitHub (firma
-- HMAC verificada) solo trae owner/name. Conocer el nombre exacto da acceso solo a esa fila.
CREATE OR REPLACE FUNCTION app.lookup_repo() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.lookup_repo', true), '') $$;
GRANT EXECUTE ON FUNCTION app.lookup_repo() TO hiremind_app;

-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
-- Un push recibido es evidencia anti-trampa: se crea y no se edita (el borrado queda para la
-- retención de F7). Las entregas del webhook tampoco se editan.
REVOKE UPDATE ON "PushEvent" FROM hiremind_app;
-- La deduplicación del webhook solo inserta (INSERT ... ON CONFLICT DO NOTHING): la app no lee,
-- edita ni borra entregas (la limpieza por antigüedad la hace el dueño).
REVOKE SELECT, UPDATE, DELETE ON "WebhookDelivery" FROM hiremind_app;

ALTER TABLE "Challenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Challenge" FORCE ROW LEVEL SECURITY;
ALTER TABLE "ChallengeRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChallengeRun" FORCE ROW LEVEL SECURITY;
ALTER TABLE "CandidateRepo" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CandidateRepo" FORCE ROW LEVEL SECURITY;
ALTER TABLE "PushEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushEvent" FORCE ROW LEVEL SECURITY;
-- WebhookDelivery no tiene empresa ni datos personales (solo el id de la entrega y el evento):
-- es la deduplicación global del webhook. RLS activo como en toda tabla, con una sola política
-- de inserción (la app no tiene SELECT sobre ella).
ALTER TABLE "WebhookDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WebhookDelivery" FORCE ROW LEVEL SECURITY;
CREATE POLICY webhook_delivery_insert ON "WebhookDelivery" FOR INSERT WITH CHECK (true);

CREATE POLICY challenge_isolation ON "Challenge"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

-- Corridas del runner: lectura de la empresa actual o la búsqueda exacta por id (callback firmado
-- del runner, solo para saber su empresa). Escritura: solo la empresa del contexto.
CREATE POLICY challenge_run_read ON "ChallengeRun" FOR SELECT
  USING ("organizationId" = app.current_org_id() OR "id" = app.lookup_id());
CREATE POLICY challenge_run_insert ON "ChallengeRun" FOR INSERT
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY challenge_run_update ON "ChallengeRun" FOR UPDATE
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY challenge_run_delete ON "ChallengeRun" FOR DELETE
  USING ("organizationId" = app.current_org_id());

-- Repos de candidatos: lectura de la empresa actual o la búsqueda exacta por nombre del repo
-- (webhook). Escritura: solo la empresa del contexto.
CREATE POLICY candidate_repo_read ON "CandidateRepo" FOR SELECT
  USING ("organizationId" = app.current_org_id() OR "repoFullName" = app.lookup_repo());
CREATE POLICY candidate_repo_insert ON "CandidateRepo" FOR INSERT
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY candidate_repo_update ON "CandidateRepo" FOR UPDATE
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY candidate_repo_delete ON "CandidateRepo" FOR DELETE
  USING ("organizationId" = app.current_org_id());

CREATE POLICY push_event_isolation ON "PushEvent"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
