-- F8 · Personas: lo mínimo que el rol `hiremind_platform` necesita para listar cuentas y
-- suspenderlas. Sigue sin BYPASSRLS y con privilegios por COLUMNA:
-- - User: nombre, correo, alta, bandera de admin, suspensión y `hasPassword` (nunca passwordHash).
-- - RefreshToken: solo usuario y fechas (última actividad, sesiones vivas) y revocar (nunca el hash
--   ni la familia).
-- - OAuthIdentity: solo el proveedor vinculado (nunca el `sub` ni el correo del proveedor).
-- La app (hiremind_app) sigue sin poder escribir la suspensión: su UPDATE de User está limitado
-- por columna desde 20270225000100_platform_demo_rls.

-- 1) `hasPassword`: espejo de `passwordHash IS NOT NULL` mantenido por la base. Así el panel sabe
--    si la cuenta tiene contraseña sin tener permiso sobre el hash. El trigger corre en cada
--    INSERT/UPDATE (la app no tiene que acordarse).
CREATE OR REPLACE FUNCTION app.user_sync_has_password() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW."hasPassword" := NEW."passwordHash" IS NOT NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER user_sync_has_password BEFORE INSERT OR UPDATE ON "User"
  FOR EACH ROW EXECUTE FUNCTION app.user_sync_has_password();

-- Relleno de las cuentas existentes. User tiene FORCE RLS (también para el dueño): se apaga solo
-- dentro de esta migración (una transacción) para que el UPDATE vea todas las filas.
ALTER TABLE "User" NO FORCE ROW LEVEL SECURITY;
UPDATE "User" SET "hasPassword" = ("passwordHash" IS NOT NULL);
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;

-- 2) Usuarios: el rol ve todas las cuentas (antes solo las de admins) con columnas acotadas, y
--    solo puede suspender o reactivar cuentas que NO son de admins de la plataforma (la API también
--    lo valida; la política es la segunda capa).
GRANT SELECT ("createdAt", "suspendedAt", "suspendedReason", "hasPassword")
  ON "User" TO hiremind_platform;
GRANT UPDATE ("suspendedAt", "suspendedReason", "updatedAt") ON "User" TO hiremind_platform;
CREATE POLICY platform_user_read ON "User" FOR SELECT TO hiremind_platform USING (true);
CREATE POLICY platform_user_suspend ON "User" FOR UPDATE TO hiremind_platform
  USING (NOT "isPlatformAdmin") WITH CHECK (NOT "isPlatformAdmin");

-- 3) Sesiones: última actividad y sesiones vivas por cuenta; al suspender se revocan todas.
GRANT SELECT ("id", "userId", "expiresAt", "revokedAt", "createdAt")
  ON "RefreshToken" TO hiremind_platform;
GRANT UPDATE ("revokedAt") ON "RefreshToken" TO hiremind_platform;
CREATE POLICY platform_refresh_token_read ON "RefreshToken" FOR SELECT TO hiremind_platform
  USING (true);
-- Solo revocar: nunca se puede "des-revocar" un token con este rol.
CREATE POLICY platform_refresh_token_revoke ON "RefreshToken" FOR UPDATE TO hiremind_platform
  USING ("revokedAt" IS NULL) WITH CHECK ("revokedAt" IS NOT NULL);

-- 4) Métodos de acceso: qué proveedores tiene vinculados la cuenta.
GRANT SELECT ("userId", "provider", "createdAt") ON "OAuthIdentity" TO hiremind_platform;
CREATE POLICY platform_oauth_identity_read ON "OAuthIdentity" FOR SELECT TO hiremind_platform
  USING (true);
