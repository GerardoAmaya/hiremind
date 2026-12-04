-- RLS de ReportShare (mismo modelo que Invitation): la app (`hiremind_app`) solo ve los enlaces de
-- la empresa fijada en la transacción, o el enlace cuyo hash coincide EXACTAMENTE con el del token
-- que llegó (vista pública, antes de conocer la empresa). Escribir siempre exige la empresa del
-- contexto. FORCE hace que la política aplique también al dueño.
-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
ALTER TABLE "ReportShare" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReportShare" FORCE ROW LEVEL SECURITY;

CREATE POLICY report_share_isolation ON "ReportShare"
  USING ("organizationId" = app.current_org_id() OR "tokenHash" = app.lookup_hash())
  WITH CHECK ("organizationId" = app.current_org_id());
