-- Cuentas de candidato (2/2). RLS de un reino SIN empresa: la app (`hiremind_app`) solo toca las
-- filas de la cuenta autenticada, fijada en la transacción con app.current_candidate_account (el id
-- sale de un JWT de candidato ya verificado, nunca del cliente). Antes de conocer la cuenta, cada
-- flujo solo ve la fila exacta que identifica con una llave propia del reino:
--  * app.candidate_lookup_hash:    SHA-256 de un link mágico o de un refresh token de candidato;
--  * app.candidate_lookup_email:   correo ya verificado (Google o link mágico) / pedido de link;
--  * app.candidate_lookup_subject: `sub` de un id_token de Google ya verificado.
-- Son variables distintas a las de las empresas (lookup_hash, lookup_email...): un flujo de empresa
-- nunca ve filas de candidatos y al revés. Sin contexto, no se ve nada.
--
-- Aplicaciones: la cuenta LEE (solo SELECT) las aplicaciones que hizo con su perfil; escribir en
-- Application sigue exigiendo la empresa del contexto (application_isolation).

CREATE OR REPLACE FUNCTION app.current_candidate_account_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.current_candidate_account', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app.candidate_lookup_hash() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.candidate_lookup_hash', true), '') $$;

CREATE OR REPLACE FUNCTION app.candidate_lookup_email() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.candidate_lookup_email', true), '') $$;

CREATE OR REPLACE FUNCTION app.candidate_lookup_subject() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.candidate_lookup_subject', true), '') $$;

-- Bandera del barrido (links mágicos y refresh tokens vencidos): solo deja ver y borrar filas
-- vencidas, nunca vigentes (ver DbService.sweepCandidateAuth).
CREATE OR REPLACE FUNCTION app.candidate_sweep_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.candidate_sweep_scan', true) = 'on' $$;

GRANT EXECUTE ON FUNCTION app.current_candidate_account_id() TO hiremind_app;
GRANT EXECUTE ON FUNCTION app.candidate_lookup_hash() TO hiremind_app;
GRANT EXECUTE ON FUNCTION app.candidate_lookup_email() TO hiremind_app;
GRANT EXECUTE ON FUNCTION app.candidate_lookup_subject() TO hiremind_app;
GRANT EXECUTE ON FUNCTION app.candidate_sweep_scan() TO hiremind_app;

-- Privilegios explícitos (además de los DEFAULT PRIVILEGES de identity_rls).
GRANT SELECT, INSERT, UPDATE, DELETE ON "CandidateAccount", "CandidateRefreshToken", "CandidateMagicLink" TO hiremind_app;

ALTER TABLE "CandidateAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CandidateAccount" FORCE ROW LEVEL SECURITY;
ALTER TABLE "CandidateRefreshToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CandidateRefreshToken" FORCE ROW LEVEL SECURITY;
ALTER TABLE "CandidateMagicLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CandidateMagicLink" FORCE ROW LEVEL SECURITY;

-- Cuenta: la propia (leer, crear, editar, borrar). Crear exige fijar antes el id nuevo.
CREATE POLICY candidate_account_self ON "CandidateAccount"
  USING ("id" = app.current_candidate_account_id())
  WITH CHECK ("id" = app.current_candidate_account_id());

-- Entrada: búsqueda exacta por correo verificado o por `sub` de Google. Solo lectura.
CREATE POLICY candidate_account_lookup ON "CandidateAccount" FOR SELECT
  USING ("email" = app.candidate_lookup_email() OR "googleSubject" = app.candidate_lookup_subject());

-- Refresh tokens: los de la cuenta; o la búsqueda exacta por hash (refresh/logout) y el barrido
-- de vencidos. Escribir siempre exige la cuenta del contexto.
CREATE POLICY candidate_refresh_token_owner ON "CandidateRefreshToken"
  USING (
    "candidateAccountId" = app.current_candidate_account_id()
    OR "tokenHash" = app.candidate_lookup_hash()
    OR (app.candidate_sweep_scan() AND "expiresAt" < now())
  )
  WITH CHECK ("candidateAccountId" = app.current_candidate_account_id());

-- Links mágicos: crear y borrar los del correo pedido; canjear por el hash exacto; el barrido solo
-- ve los vencidos.
CREATE POLICY candidate_magic_link_access ON "CandidateMagicLink"
  USING (
    "tokenHash" = app.candidate_lookup_hash()
    OR "email" = app.candidate_lookup_email()
    OR (app.candidate_sweep_scan() AND "expiresAt" < now())
  )
  WITH CHECK ("email" = app.candidate_lookup_email() OR "tokenHash" = app.candidate_lookup_hash());

-- Aplicaciones hechas con la cuenta: solo lectura y solo las propias.
CREATE POLICY application_candidate_account_read ON "Application" FOR SELECT
  USING ("candidateAccountId" = app.current_candidate_account_id());
