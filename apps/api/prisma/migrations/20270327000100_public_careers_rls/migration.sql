-- Careers (2/2). RLS de Application (mismo modelo que hiring_rls) y dos búsquedas previas al
-- contexto, cada una limitada a la fila exacta que se conoce:
--  * la página pública busca la empresa por su slug (app.lookup_slug), solo si está activa y no
--    es demo; con su id ya verificado, todo lo demás va con app.current_org;
--  * confirmar o borrar una aplicación busca por el SHA-256 del token (app.lookup_hash).
-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.

CREATE OR REPLACE FUNCTION app.lookup_slug() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.lookup_slug', true), '') $$;
GRANT EXECUTE ON FUNCTION app.lookup_slug() TO hiremind_app;

-- Bandera de transacción del barrido de careers (purga de no confirmadas y perfiles en cola):
-- solo devuelve ids de empresa, nunca filas (ver DbService.careersSweepOrgs).
CREATE OR REPLACE FUNCTION app.careers_sweep_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.careers_sweep_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.careers_sweep_scan() TO hiremind_app;

-- El OWNER puede cambiar el slug de su página (UPDATE limitado por columna desde platform_demo_rls).
GRANT UPDATE ("slug") ON "Organization" TO hiremind_app;

-- Empresa por slug: solo lectura, solo esa fila y solo si su página puede ser pública.
CREATE POLICY org_careers_lookup ON "Organization" FOR SELECT
  USING ("slug" = app.lookup_slug() AND "suspendedAt" IS NULL AND NOT "isDemo");

ALTER TABLE "Application" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Application" FORCE ROW LEVEL SECURITY;

CREATE POLICY application_isolation ON "Application"
  USING (
    "organizationId" = app.current_org_id()
    OR "confirmTokenHash" = app.lookup_hash()
    OR "deletionTokenHash" = app.lookup_hash()
  )
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY application_sweep_scan ON "Application" FOR SELECT
  USING (app.careers_sweep_scan() AND ("status" = 'PENDING_CONFIRMATION' OR "profileDeferred"));
