-- RLS de Notification. Las notificaciones las crean los flujos de la empresa (también trabajos en
-- segundo plano que solo fijan la empresa, sin usuario) para los miembros: INSERT exige la empresa
-- del contexto. Leer, marcar como leída o borrar exige además ser el destinatario (el usuario
-- verificado del request): otro usuario de la misma empresa no ve filas ajenas y ninguna otra
-- empresa ve nada. Sin contexto no se ve nada.

GRANT SELECT, INSERT, UPDATE, DELETE ON "Notification" TO hiremind_app;

ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" FORCE ROW LEVEL SECURITY;

CREATE POLICY notification_insert ON "Notification" FOR INSERT
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE POLICY notification_recipient_select ON "Notification" FOR SELECT
  USING ("organizationId" = app.current_org_id() AND "userId" = app.current_user_id());

CREATE POLICY notification_recipient_update ON "Notification" FOR UPDATE
  USING ("organizationId" = app.current_org_id() AND "userId" = app.current_user_id())
  WITH CHECK ("organizationId" = app.current_org_id() AND "userId" = app.current_user_id());

CREATE POLICY notification_recipient_delete ON "Notification" FOR DELETE
  USING ("organizationId" = app.current_org_id() AND "userId" = app.current_user_id());
