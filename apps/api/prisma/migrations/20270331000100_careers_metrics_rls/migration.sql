-- Métricas de careers (2/2). RLS por empresa (mismo modelo que hiring_rls) y el barrido de
-- retención: una bandera de transacción (como app.careers_sweep_scan) que deja ver y borrar SOLO
-- filas más viejas que la retención (396 días, ver CAREERS_METRICS_RETENTION_DAYS), nunca las
-- vigentes ni de otra forma. Privilegios: los DEFAULT PRIVILEGES de identity_rls ya dan
-- SELECT/INSERT/UPDATE/DELETE.

ALTER TABLE "CareersMetric" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CareersMetric" FORCE ROW LEVEL SECURITY;

CREATE POLICY careers_metric_isolation ON "CareersMetric"
  USING ("organizationId" = app.current_org_id())
  WITH CHECK ("organizationId" = app.current_org_id());

CREATE OR REPLACE FUNCTION app.careers_metrics_purge_scan() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT current_setting('app.careers_metrics_purge_scan', true) = 'on' $$;
GRANT EXECUTE ON FUNCTION app.careers_metrics_purge_scan() TO hiremind_app;

-- El DELETE con WHERE también necesita leer la fila: la misma condición para SELECT y DELETE.
CREATE POLICY careers_metric_purge_read ON "CareersMetric" FOR SELECT TO hiremind_app
  USING (app.careers_metrics_purge_scan() AND "day" < CURRENT_DATE - 396);

CREATE POLICY careers_metric_purge ON "CareersMetric" FOR DELETE TO hiremind_app
  USING (app.careers_metrics_purge_scan() AND "day" < CURRENT_DATE - 396);
