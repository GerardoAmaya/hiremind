-- RLS del entregable de F4.5 (mismo modelo que challenge_engine_rls): la app (`hiremind_app`) solo
-- ve filas de la empresa fijada en la transacción; FORCE hace que la política aplique al dueño.
-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
ALTER TABLE "Deliverable" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Deliverable" FORCE ROW LEVEL SECURITY;

CREATE POLICY deliverable_isolation ON "Deliverable"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
