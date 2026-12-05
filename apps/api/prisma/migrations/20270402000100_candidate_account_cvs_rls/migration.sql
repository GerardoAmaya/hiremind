-- Dos CV por cuenta de candidato (2/2). RLS igual que el resto del reino de candidatos: la app
-- (`hiremind_app`) solo ve y escribe los CV de la cuenta autenticada, fijada en la transacción con
-- app.current_candidate_account (el id sale de un JWT de candidato ya verificado, nunca del
-- cliente). Sin contexto no se ve nada; ningún flujo de empresa ve estas filas.

GRANT SELECT, INSERT, UPDATE, DELETE ON "CandidateAccountCv" TO hiremind_app;

ALTER TABLE "CandidateAccountCv" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CandidateAccountCv" FORCE ROW LEVEL SECURITY;

CREATE POLICY candidate_account_cv_owner ON "CandidateAccountCv"
  USING ("candidateAccountId" = app.current_candidate_account_id())
  WITH CHECK ("candidateAccountId" = app.current_candidate_account_id());
