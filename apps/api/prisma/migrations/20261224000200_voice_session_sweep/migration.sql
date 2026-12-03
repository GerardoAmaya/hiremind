-- Barrido de sesiones de voz colgadas (F3). Mismo modelo que app.ai_budget_scan(): una bandera de
-- transacción que abre UNA consulta entre empresas. Con la bandera, la app solo ve sesiones en vuelo
-- (ISSUED o ACTIVE) y la API solo lee de ellas el organizationId; el cierre de cada sesión ocurre
-- después, en una transacción con esa empresa en contexto (RLS normal).
-- Solo SQL: no cambia el esquema de Prisma.
CREATE OR REPLACE FUNCTION app.voice_sweep_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.voice_sweep_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.voice_sweep_scan() TO hiremind_app;

-- Solo lectura y solo sesiones en vuelo: escribir sigue exigiendo la empresa del contexto.
CREATE POLICY voice_session_sweep_scan ON "VoiceSession" FOR SELECT
  USING (app.voice_sweep_scan() AND "status" IN ('ISSUED', 'ACTIVE'));
