-- RLS de F6 (mismo modelo que grading_rls): la app (`hiremind_app`) solo ve filas de la empresa
-- fijada en la transacción; FORCE hace que la política aplique al dueño.
-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
ALTER TABLE "DefenseBank" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DefenseBank" FORCE ROW LEVEL SECURITY;
ALTER TABLE "DefenseHighlight" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DefenseHighlight" FORCE ROW LEVEL SECURITY;

CREATE POLICY defense_bank_isolation ON "DefenseBank"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY defense_highlight_isolation ON "DefenseHighlight"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
