-- Cuentas de candidato: vincular aplicaciones hechas como invitado. Solo agrega (compatible hacia
-- atrás): una función de contexto, una política de SOLO LECTURA y un índice parcial.
--
-- Al entrar con un correo verificado (Google con email_verified o link mágico canjeado), las
-- aplicaciones como invitado de ESE correo, ya confirmadas por correo y sin cuenta, pasan a la
-- cuenta. Buscarlas cruza empresas, así que la búsqueda va en su propia transacción con
-- app.candidate_link_email (el correo verificado, nunca uno pedido por el cliente) y devuelve solo
-- ids (ver DbService.guestApplicationsForEmail). El vínculo se escribe después empresa por empresa
-- con app.current_org (application_isolation), condicionado a que la fila siga sin cuenta.
--
-- Es una variable distinta de app.candidate_lookup_email: esa se fija al PEDIR un link mágico (correo
-- aún sin verificar) y nunca debe dejar ver aplicaciones.

CREATE OR REPLACE FUNCTION app.candidate_link_email() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.candidate_link_email', true), '') $$;
GRANT EXECUTE ON FUNCTION app.candidate_link_email() TO hiremind_app;

-- Solo lectura, solo filas confirmadas, sin cuenta y del correo exacto (normalizado).
CREATE POLICY application_candidate_link_scan ON "Application" FOR SELECT
  USING (
    "candidateAccountId" IS NULL
    AND "confirmedAt" IS NOT NULL
    AND "status" <> 'PENDING_CONFIRMATION'
    AND lower(btrim("email")) = app.candidate_link_email()
  );

-- Búsqueda por correo normalizado entre empresas, solo sobre las filas que se pueden vincular.
CREATE INDEX "Application_guest_link_email_idx" ON "Application" (lower(btrim("email")))
  WHERE "candidateAccountId" IS NULL AND "confirmedAt" IS NOT NULL;
