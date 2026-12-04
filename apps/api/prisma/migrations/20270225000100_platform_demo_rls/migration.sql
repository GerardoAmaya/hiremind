-- F8 · RLS del panel de la plataforma, cuotas y demo.
--
-- 1) Rol `hiremind_platform` para el panel de super admin: NO se salta RLS ni es dueño de nada.
--    Ve solo lo agregable, con privilegios por COLUMNA (nunca nombres, correos, CV, transcripciones
--    ni grabaciones de candidatos) y políticas explícitas TO hiremind_platform. Escribe solo la
--    suspensión y las cuotas de Organization, la bitácora de la plataforma y entradas
--    `platform.*` en AuditLog.
--
--    Igual que hiremind_app, se crea NOLOGIN: habilitar el login es tarea del operador, fuera de
--    las migraciones (local/CI: `pnpm --filter @hiremind/api db:setup` con PLATFORM_DATABASE_URL;
--    producción: `ALTER ROLE hiremind_platform WITH LOGIN PASSWORD '<secreto>'` a mano, y la URL
--    va a Secret Manager como PLATFORM_DATABASE_URL).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hiremind_platform') THEN
    CREATE ROLE hiremind_platform NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO hiremind_platform;
GRANT USAGE ON SCHEMA app TO hiremind_platform;
GRANT EXECUTE ON FUNCTION app.current_org_id() TO hiremind_platform;
GRANT EXECUTE ON FUNCTION app.current_user_id() TO hiremind_platform;
GRANT EXECUTE ON FUNCTION app.lookup_hash() TO hiremind_platform;
GRANT EXECUTE ON FUNCTION app.lookup_email() TO hiremind_platform;

-- Empresas: metadatos, suspensión y cuotas. Ni la configuración de GitHub ni los ids de la demo.
GRANT SELECT ("id", "name", "slug", "retentionDays", "createdAt", "updatedAt", "suspendedAt",
  "interviewsPerDayLimit", "aiMonthlyBudgetUsd", "isDemo", "demoExpiresAt")
  ON "Organization" TO hiremind_platform;
GRANT UPDATE ("suspendedAt", "interviewsPerDayLimit", "aiMonthlyBudgetUsd", "updatedAt")
  ON "Organization" TO hiremind_platform;
CREATE POLICY platform_org_read ON "Organization" FOR SELECT TO hiremind_platform USING (true);
CREATE POLICY platform_org_update ON "Organization" FOR UPDATE TO hiremind_platform
  USING (true) WITH CHECK (true);

-- Usuarios: solo los admins de la plataforma (re-verificación de la bandera y autor de la
-- bitácora). Los demás usuarios no existen para este rol.
GRANT SELECT ("id", "name", "email", "isPlatformAdmin") ON "User" TO hiremind_platform;
CREATE POLICY platform_admin_users ON "User" FOR SELECT TO hiremind_platform
  USING ("isPlatformAdmin");

-- Conteos: miembros, vacantes, entrevistas (solo ids, estado y fechas).
GRANT SELECT ("id", "organizationId", "userId", "role", "createdAt") ON "Membership" TO hiremind_platform;
CREATE POLICY platform_membership_read ON "Membership" FOR SELECT TO hiremind_platform USING (true);
GRANT SELECT ("id", "organizationId", "status", "createdAt") ON "Job" TO hiremind_platform;
CREATE POLICY platform_job_read ON "Job" FOR SELECT TO hiremind_platform USING (true);
GRANT SELECT ("id", "organizationId", "status", "createdAt") ON "Interview" TO hiremind_platform;
CREATE POLICY platform_interview_read ON "Interview" FOR SELECT TO hiremind_platform USING (true);

-- Consumo de IA (sin promptRef ni correlationId) y voz (duración y latencias).
GRANT SELECT ("id", "organizationId", "task", "provider", "model", "inputTokens", "outputTokens",
  "costUsd", "latencyMs", "success", "createdAt") ON "AiCall" TO hiremind_platform;
CREATE POLICY platform_ai_call_read ON "AiCall" FOR SELECT TO hiremind_platform USING (true);
GRANT SELECT ("id", "organizationId", "status", "durationMs", "latencyP50Ms", "latencyP95Ms",
  "issuedAt", "endedAt") ON "VoiceSession" TO hiremind_platform;
CREATE POLICY platform_voice_session_read ON "VoiceSession" FOR SELECT TO hiremind_platform USING (true);

-- AuditLog de la empresa: solo qué pasó y cuándo (sin antes/después, que pueden traer datos de
-- candidatos). Inserta solo acciones `platform.*` (transparencia hacia la empresa).
GRANT SELECT ("id", "organizationId", "actorId", "action", "targetType", "createdAt")
  ON "AuditLog" TO hiremind_platform;
GRANT INSERT ("id", "organizationId", "actorId", "action", "targetType", "targetId", "after")
  ON "AuditLog" TO hiremind_platform;
CREATE POLICY platform_audit_read ON "AuditLog" FOR SELECT TO hiremind_platform USING (true);
CREATE POLICY platform_audit_insert ON "AuditLog" FOR INSERT TO hiremind_platform
  WITH CHECK ("action" LIKE 'platform.%');

-- 2) Bitácora de la plataforma (solo de agregar). La app solo inserta alertas del sistema de la
--    empresa del contexto (sin autor); no la lee.
GRANT SELECT, INSERT ON "PlatformAuditLog" TO hiremind_platform;
REVOKE SELECT, UPDATE, DELETE ON "PlatformAuditLog" FROM hiremind_app;
ALTER TABLE "PlatformAuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformAuditLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_audit_log_read ON "PlatformAuditLog" FOR SELECT TO hiremind_platform
  USING (true);
CREATE POLICY platform_audit_log_insert ON "PlatformAuditLog" FOR INSERT TO hiremind_platform
  WITH CHECK ("action" LIKE 'platform.%');
CREATE POLICY app_platform_alert_insert ON "PlatformAuditLog" FOR INSERT TO hiremind_app
  WITH CHECK (
    "organizationId" = app.current_org_id()
    AND "actorId" IS NULL
    AND "action" IN ('org.ai_budget.warning', 'org.ai_budget.exceeded', 'org.interview_quota.exceeded')
  );

-- 3) Endurecimiento de la app: ni la suspensión, ni las cuotas, ni la bandera de la demo, ni
--    isPlatformAdmin se pueden escribir con hiremind_app (aunque un endpoint tuviera un bug).
REVOKE UPDATE ON "Organization" FROM hiremind_app;
GRANT UPDATE ("name", "postReviewToPr", "retentionDays", "candidateFeedback", "updatedAt",
  "aiBudgetWarnedMonth", "aiBudgetExceededMonth", "demoLiveRoundsUsed")
  ON "Organization" TO hiremind_app;
-- Prisma manda todas las columnas en el INSERT (también los valores por defecto), así que la
-- bandera se fija con una política RESTRICTIVA (se suma con AND a las demás): la app solo puede
-- crear usuarios con isPlatformAdmin = false. El UPDATE se limita por columna.
CREATE POLICY user_never_platform_admin ON "User" AS RESTRICTIVE FOR INSERT TO hiremind_app
  WITH CHECK (NOT "isPlatformAdmin");
REVOKE UPDATE ON "User" FROM hiremind_app;
GRANT UPDATE ("email", "passwordHash", "name", "locale", "updatedAt") ON "User" TO hiremind_app;

-- 4) Demo: contador global de demos por IP (HMAC, sin datos personales). La app inserta, cuenta y
--    borra las viejas; no edita.
REVOKE UPDATE ON "DemoStart" FROM hiremind_app;
ALTER TABLE "DemoStart" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DemoStart" FORCE ROW LEVEL SECURITY;
CREATE POLICY demo_start_app ON "DemoStart" TO hiremind_app USING (true) WITH CHECK (true);

-- Barrido de demos vencidas (Cloud Scheduler). Mismo modelo que app.retention_scan(): una bandera
-- de transacción que abre UNA consulta entre empresas y solo ve empresas demo ya vencidas. El
-- borrado va después, empresa por empresa, con esa empresa en contexto (RLS normal).
CREATE OR REPLACE FUNCTION app.demo_sweep_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.demo_sweep_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.demo_sweep_scan() TO hiremind_app;
CREATE POLICY organization_demo_sweep_scan ON "Organization" FOR SELECT TO hiremind_app
  USING (app.demo_sweep_scan() AND "isDemo" AND "demoExpiresAt" < now());
