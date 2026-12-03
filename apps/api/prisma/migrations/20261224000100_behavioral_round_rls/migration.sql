-- RLS de las tablas de F3 (mismo modelo que hiring_rls): la app (`hiremind_app`) solo ve filas de
-- la empresa fijada en la transacción; FORCE hace que la política aplique también al dueño.

-- Búsqueda exacta por id antes de conocer la empresa: el gateway de voz cierra una sesión solo con
-- su id (ruta interna firmada con HMAC). Conocer el UUID exacto da acceso solo a esa fila.
CREATE OR REPLACE FUNCTION app.lookup_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.lookup_id', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION app.lookup_id() TO hiremind_app;

-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.
-- La transcripción y la evaluación no se editan: se crean (y se borran por retención en F7).
REVOKE UPDATE ON "TranscriptSegment" FROM hiremind_app;
REVOKE UPDATE ON "Evaluation" FROM hiremind_app;

ALTER TABLE "Round" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Round" FORCE ROW LEVEL SECURITY;
ALTER TABLE "VoiceSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VoiceSession" FORCE ROW LEVEL SECURITY;
ALTER TABLE "TranscriptSegment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TranscriptSegment" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Recording" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Recording" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Evaluation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Evaluation" FORCE ROW LEVEL SECURITY;

CREATE POLICY round_isolation ON "Round"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

-- Sesiones de voz: lectura de la empresa actual o la búsqueda exacta por id (cierre desde el
-- gateway, solo para saber su empresa). Escritura: solo la empresa del contexto.
CREATE POLICY voice_session_read ON "VoiceSession" FOR SELECT
  USING ("organizationId" = app.current_org_id() OR "id" = app.lookup_id());
CREATE POLICY voice_session_insert ON "VoiceSession" FOR INSERT
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY voice_session_update ON "VoiceSession" FOR UPDATE
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
CREATE POLICY voice_session_delete ON "VoiceSession" FOR DELETE
  USING ("organizationId" = app.current_org_id());

CREATE POLICY transcript_segment_isolation ON "TranscriptSegment"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY recording_isolation ON "Recording"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY evaluation_isolation ON "Evaluation"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());
