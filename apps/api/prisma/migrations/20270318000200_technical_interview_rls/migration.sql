-- Modo de evaluación TECHNICAL_INTERVIEW (3/3). RLS de la tabla nueva (mismo modelo que
-- defense_rls): la app (`hiremind_app`) solo ve filas de la empresa fijada en la transacción;
-- FORCE hace que la política aplique al dueño.
-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
ALTER TABLE "TechnicalQuestionSet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TechnicalQuestionSet" FORCE ROW LEVEL SECURITY;

CREATE POLICY technical_question_set_isolation ON "TechnicalQuestionSet"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

-- Las preguntas congeladas no cambian: lo que se preguntó es lo que se califica.
REVOKE UPDATE ON "TechnicalQuestionSet" FROM hiremind_app;
