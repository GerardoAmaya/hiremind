-- F8 · Alta de empresas e invitaciones desde el panel de la plataforma. Sin cambios de esquema:
-- solo los privilegios mínimos para que `hiremind_platform` (sin BYPASSRLS) cree una empresa e
-- invite personas con el modelo de invitaciones de siempre. Nunca crea usuarios, contraseñas ni
-- sesiones: la persona acepta la invitación ella misma.

-- 1) Empresas: solo id, nombre, slug y updatedAt (lo demás toma su valor por defecto). Nunca una
--    empresa demo ni una ya suspendida.
GRANT INSERT ("id", "name", "slug", "updatedAt") ON "Organization" TO hiremind_platform;
CREATE POLICY platform_org_insert ON "Organization" FOR INSERT TO hiremind_platform
  WITH CHECK (NOT "isDemo" AND "demoExpiresAt" IS NULL AND "suspendedAt" IS NULL);

-- 2) Invitaciones: leer las pendientes (sin el hash del token), crear y reemplazar una pendiente.
--    Solo en empresas que no son demo ni están suspendidas; nunca una ya aceptada.
GRANT SELECT ("id", "organizationId", "email", "role", "invitedById", "expiresAt", "acceptedAt",
  "createdAt") ON "Invitation" TO hiremind_platform;
GRANT INSERT ("id", "organizationId", "email", "role", "tokenHash", "invitedById", "expiresAt")
  ON "Invitation" TO hiremind_platform;
GRANT DELETE ON "Invitation" TO hiremind_platform;
CREATE POLICY platform_invitation_read ON "Invitation" FOR SELECT TO hiremind_platform
  USING (true);
CREATE POLICY platform_invitation_insert ON "Invitation" FOR INSERT TO hiremind_platform
  WITH CHECK (
    "acceptedAt" IS NULL
    AND EXISTS (
      SELECT 1 FROM "Organization" o
      WHERE o."id" = "organizationId" AND NOT o."isDemo" AND o."suspendedAt" IS NULL
    )
  );
CREATE POLICY platform_invitation_delete ON "Invitation" FOR DELETE TO hiremind_platform
  USING ("acceptedAt" IS NULL);
