-- RLS de F5 (mismo modelo que challenge_engine_rls): la app (`hiremind_app`) solo ve filas de la
-- empresa fijada en la transacción; FORCE hace que la política aplique al dueño.
-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
ALTER TABLE "Grade" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Grade" FORCE ROW LEVEL SECURITY;
ALTER TABLE "CodeReviewComment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CodeReviewComment" FORCE ROW LEVEL SECURITY;

CREATE POLICY grade_isolation ON "Grade"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY code_review_comment_isolation ON "CodeReviewComment"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
