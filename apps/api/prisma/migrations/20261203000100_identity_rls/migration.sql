-- Segunda capa de aislamiento: Row Level Security.
-- La app se conecta con `hiremind_app` (sin SUPERUSER ni BYPASSRLS, no es dueño de las tablas),
-- y en cada transacción fija su contexto con set_config(..., true). Sin contexto, no ve nada.
--
-- El rol se crea NOLOGIN: habilitar el login es tarea del operador, fuera de las migraciones
-- (local/CI: `pnpm --filter @hiremind/api db:setup`; producción: ALTER ROLE ... LOGIN PASSWORD
-- con un secreto, o GRANT hiremind_app a un rol de Neon).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hiremind_app') THEN
    CREATE ROLE hiremind_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

-- Funciones de contexto. NULLIF: un GUC fijado con alcance de transacción vuelve a '' al terminar.
CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_org', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_user', true), '')::uuid $$;

-- Búsquedas previas al contexto (login, refresh, invitación): conocer la llave exacta da acceso
-- solo a esa fila. Los tokens se comparan por su SHA-256, nunca en claro.
CREATE OR REPLACE FUNCTION app.lookup_hash() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.lookup_hash', true), '') $$;

CREATE OR REPLACE FUNCTION app.lookup_email() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.lookup_email', true), '') $$;

-- Privilegios mínimos.
GRANT USAGE ON SCHEMA public TO hiremind_app;
GRANT USAGE ON SCHEMA app TO hiremind_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO hiremind_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "Organization", "User", "Membership", "RefreshToken", "Invitation" TO hiremind_app;
-- La bitácora de auditoría es solo de agregar: ni UPDATE ni DELETE.
GRANT SELECT, INSERT ON "AuditLog" TO hiremind_app;
-- Las tablas futuras heredan SELECT/INSERT/UPDATE/DELETE; cada migración debe activar su RLS.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hiremind_app;

-- FORCE: la política aplica incluso al dueño de la tabla (defensa si alguien conecta como dueño).
ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Organization" FORCE ROW LEVEL SECURITY;
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Membership" FORCE ROW LEVEL SECURITY;
ALTER TABLE "RefreshToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RefreshToken" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Invitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invitation" FORCE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;

-- Empresa: solo la del contexto.
CREATE POLICY org_isolation ON "Organization"
  USING ("id" = app.current_org_id())
  WITH CHECK ("id" = app.current_org_id());

-- Usuario: uno mismo, la búsqueda exacta por email (login) o los miembros de la empresa actual.
CREATE POLICY user_visibility ON "User"
  USING (
    "id" = app.current_user_id()
    OR "email" = app.lookup_email()
    OR "id" IN (SELECT m."userId" FROM "Membership" m WHERE m."organizationId" = app.current_org_id())
  )
  WITH CHECK ("id" = app.current_user_id());

-- Membresía: las de la empresa actual. Sin empresa en contexto (login), solo las del propio usuario.
CREATE POLICY membership_isolation ON "Membership"
  USING (
    "organizationId" = app.current_org_id()
    OR (app.current_org_id() IS NULL AND "userId" = app.current_user_id())
  )
  WITH CHECK ("organizationId" = app.current_org_id());

-- Refresh tokens: los del usuario (en su empresa actual) o la búsqueda exacta por hash.
CREATE POLICY refresh_token_owner ON "RefreshToken"
  USING (
    ("userId" = app.current_user_id()
      AND (app.current_org_id() IS NULL OR "organizationId" = app.current_org_id()))
    OR "tokenHash" = app.lookup_hash()
  )
  WITH CHECK ("userId" = app.current_user_id() AND "organizationId" = app.current_org_id());

-- Invitaciones: las de la empresa actual o la búsqueda exacta por hash del token.
CREATE POLICY invitation_isolation ON "Invitation"
  USING ("organizationId" = app.current_org_id() OR "tokenHash" = app.lookup_hash())
  WITH CHECK ("organizationId" = app.current_org_id());

-- Auditoría: solo la de la empresa actual.
CREATE POLICY audit_isolation ON "AuditLog"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
