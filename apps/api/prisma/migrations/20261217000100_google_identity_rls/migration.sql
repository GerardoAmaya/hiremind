-- RLS de OAuthIdentity (mismo modelo que identity_rls). Es una tabla de usuario, sin empresa,
-- como RefreshToken: la app ve las identidades del usuario en contexto o la búsqueda exacta por
-- `sub` del proveedor (antes de saber quién es el usuario, igual que lookup_email en el login).

CREATE OR REPLACE FUNCTION app.lookup_subject() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.lookup_subject', true), '') $$;
GRANT EXECUTE ON FUNCTION app.lookup_subject() TO hiremind_app;

-- Privilegios explícitos (además de los DEFAULT PRIVILEGES): sin UPDATE, una identidad no se
-- reasigna a otro usuario; se crea o se borra.
GRANT SELECT, INSERT, DELETE ON "OAuthIdentity" TO hiremind_app;
REVOKE UPDATE ON "OAuthIdentity" FROM hiremind_app;

ALTER TABLE "OAuthIdentity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OAuthIdentity" FORCE ROW LEVEL SECURITY;

-- Lectura: las del propio usuario o la búsqueda exacta por `sub`. Escritura: solo para el usuario
-- del contexto (se fija después de verificar el id_token de Google).
CREATE POLICY oauth_identity_owner ON "OAuthIdentity"
  USING ("userId" = app.current_user_id() OR "subject" = app.lookup_subject())
  WITH CHECK ("userId" = app.current_user_id());
