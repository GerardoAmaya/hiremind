-- Cuentas de candidato: endurecimiento tras la revisión. Compatible hacia atrás (solo relaja una
-- columna y agrega una tabla nueva).
--
-- 1) El link mágico puede pedirse sin la casilla del aviso (quien ya tiene cuenta): la versión del
--    aviso pasa a ser opcional. El canje exige el aviso si la cuenta todavía no existe.
ALTER TABLE "CandidateMagicLink" ALTER COLUMN "consentVersion" DROP NOT NULL;

-- 2) Reserva atómica de importaciones con IA (tope global y por persona). Se inserta ANTES de
--    llamar a la IA bajo pg_advisory_xact_lock, así dos solicitudes simultáneas no pasan juntas.
CREATE TABLE "CandidateImportReservation" (
    "id" UUID NOT NULL,
    "emailHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateImportReservation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CandidateImportReservation" ADD CONSTRAINT "CandidateImportReservation_hash_check"
  CHECK ("emailHash" ~ '^[0-9a-f]{64}$');

CREATE INDEX "CandidateImportReservation_createdAt_idx" ON "CandidateImportReservation"("createdAt");
CREATE INDEX "CandidateImportReservation_emailHash_createdAt_idx" ON "CandidateImportReservation"("emailHash", "createdAt");

-- RLS: sin empresa ni cuenta (solo hashes). La app solo la ve dentro de la transacción de reserva
-- (bandera app.candidate_import_scan) y el barrido solo ve filas de hace más de dos días.
CREATE OR REPLACE FUNCTION app.candidate_import_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.candidate_import_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.candidate_import_scan() TO hiremind_app;

GRANT SELECT, INSERT, DELETE ON "CandidateImportReservation" TO hiremind_app;
ALTER TABLE "CandidateImportReservation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CandidateImportReservation" FORCE ROW LEVEL SECURITY;

CREATE POLICY candidate_import_reservation_access ON "CandidateImportReservation"
  USING (
    app.candidate_import_scan()
    OR (app.candidate_sweep_scan() AND "createdAt" < now() - interval '2 days')
  )
  WITH CHECK (app.candidate_import_scan());
