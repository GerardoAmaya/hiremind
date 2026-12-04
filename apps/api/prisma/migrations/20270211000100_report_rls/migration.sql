-- RLS de F7 (mismo modelo que defense_rls): la app (`hiremind_app`) solo ve filas de la empresa
-- fijada en la transacción; FORCE hace que la política aplique al dueño.
ALTER TABLE "Report" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Report" FORCE ROW LEVEL SECURITY;
ALTER TABLE "ScoreOverride" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScoreOverride" FORCE ROW LEVEL SECURITY;

CREATE POLICY report_isolation ON "Report"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY score_override_isolation ON "ScoreOverride"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

-- Historial de ajustes: solo de agregar, como AuditLog (ni UPDATE ni DELETE para la app).
REVOKE UPDATE, DELETE ON "ScoreOverride" FROM hiremind_app;

-- Job de retención (Cloud Scheduler diario). Mismo modelo que app.voice_sweep_scan(): una bandera
-- de transacción que abre UNA consulta entre empresas. Con la bandera, la app solo ve las empresas
-- (para leer su retentionDays) y las entrevistas todavía sin purgar; la API solo lee de ellas el id
-- de la empresa. La purga va después, empresa por empresa, con esa empresa en contexto (RLS).
CREATE OR REPLACE FUNCTION app.retention_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.retention_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.retention_scan() TO hiremind_app;

-- Solo lectura: escribir sigue exigiendo la empresa del contexto.
CREATE POLICY organization_retention_scan ON "Organization" FOR SELECT
  USING (app.retention_scan());
CREATE POLICY interview_retention_scan ON "Interview" FOR SELECT
  USING (app.retention_scan() AND "dataPurgedAt" IS NULL);
-- CV de candidatos sin entrevista viva (nunca invitados o ya purgados): solo los que aún tienen CV.
CREATE POLICY candidate_retention_scan ON "Candidate" FOR SELECT
  USING (app.retention_scan() AND "cvKey" IS NOT NULL);

-- Purga (retención o "borrar mis datos"): la evaluación sigue sin UPDATE para la app; la única
-- escritura permitida es reemplazar su "result" por la versión con las citas redactadas, desde esta
-- función (SECURITY DEFINER) y solo para una fila de la empresa fijada en la transacción. El filtro
-- explícito por empresa se mantiene aunque el dueño de la función salte RLS.
CREATE OR REPLACE FUNCTION app.redact_evaluation(p_id uuid, p_result jsonb) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  affected integer;
BEGIN
  IF app.current_org_id() IS NULL THEN
    RAISE EXCEPTION 'organization context required';
  END IF;
  UPDATE "Evaluation" SET "result" = p_result
    WHERE "id" = p_id AND "organizationId" = app.current_org_id();
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END $$;
REVOKE ALL ON FUNCTION app.redact_evaluation(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.redact_evaluation(uuid, jsonb) TO hiremind_app;
