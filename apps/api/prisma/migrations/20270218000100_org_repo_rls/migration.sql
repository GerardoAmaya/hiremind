-- RLS de F4.6 (mismo modelo que challenge_engine_rls): la app (`hiremind_app`) solo ve filas de la
-- empresa fijada en la transacción; FORCE hace que la política aplique al dueño.

-- Búsqueda exacta por id de instalación antes de conocer la empresa: el webhook de GitHub (firma
-- HMAC verificada) solo trae installation.id, y el callback de instalación necesita saber si esa
-- instalación ya está atada a OTRA empresa. Conocer el id exacto da acceso de lectura solo a esa fila.
CREATE OR REPLACE FUNCTION app.lookup_installation() RETURNS bigint
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.lookup_installation', true), '')::bigint $$;
GRANT EXECUTE ON FUNCTION app.lookup_installation() TO hiremind_app;

ALTER TABLE "GithubConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GithubConnection" FORCE ROW LEVEL SECURITY;

-- Lectura: la empresa actual o la búsqueda exacta por instalación. Escritura: solo la empresa del
-- contexto (el webhook fija la empresa encontrada antes de actualizar).
CREATE POLICY github_connection_read ON "GithubConnection" FOR SELECT
  USING ("organizationId" = app.current_org_id() OR "installationId" = app.lookup_installation());
CREATE POLICY github_connection_insert ON "GithubConnection" FOR INSERT
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY github_connection_update ON "GithubConnection" FOR UPDATE
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY github_connection_delete ON "GithubConnection" FOR DELETE
  USING ("organizationId" = app.current_org_id());
