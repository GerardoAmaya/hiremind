-- RLS del repositorio de la vacante (mismo modelo que github_connection): la app (`hiremind_app`)
-- solo ve y escribe filas de la empresa fijada en la transacción; FORCE aplica también al dueño.
ALTER TABLE "JobRepository" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "JobRepository" FORCE ROW LEVEL SECURITY;

CREATE POLICY job_repository_isolation ON "JobRepository"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

ALTER TABLE "OrgTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrgTemplate" FORCE ROW LEVEL SECURITY;

CREATE POLICY org_template_isolation ON "OrgTemplate"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
