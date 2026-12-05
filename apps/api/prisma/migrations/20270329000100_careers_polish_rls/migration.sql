-- Careers polish (2/2). RLS del perfil público (mismo modelo que hiring_rls) y la lectura del
-- sitemap: una bandera de transacción (como app.careers_sweep_scan) que abre UNA consulta entre
-- empresas y solo ve lo que ya es público: empresas activas no demo y vacantes publicadas Y
-- abiertas. Se usa solo para leer slug, id y fecha (ver DbService.careersSitemap).
-- Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan SELECT/INSERT/UPDATE/DELETE.

ALTER TABLE "CareersProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CareersProfile" FORCE ROW LEVEL SECURITY;

CREATE POLICY careers_profile_isolation ON "CareersProfile"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE OR REPLACE FUNCTION app.careers_sitemap_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.careers_sitemap_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.careers_sitemap_scan() TO hiremind_app;

CREATE POLICY organization_careers_sitemap ON "Organization" FOR SELECT TO hiremind_app
  USING (app.careers_sitemap_scan() AND "suspendedAt" IS NULL AND NOT "isDemo");

CREATE POLICY job_careers_sitemap ON "Job" FOR SELECT TO hiremind_app
  USING (app.careers_sitemap_scan() AND "published" AND "status" = 'OPEN');

