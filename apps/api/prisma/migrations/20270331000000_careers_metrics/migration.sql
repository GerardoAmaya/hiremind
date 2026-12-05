-- Métricas de careers (1/2): contadores diarios agregados de la página pública de empleos. Solo
-- agrega una tabla nueva (compatible hacia atrás). Sin IP, cookies ni datos personales: empresa,
-- día UTC, vacante (NIL_UUID = página de la empresa) y cuatro contadores.

-- CreateTable
CREATE TABLE "CareersMetric" (
    "organizationId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "jobId" UUID NOT NULL,
    "pageViews" INTEGER NOT NULL DEFAULT 0,
    "applyStarts" INTEGER NOT NULL DEFAULT 0,
    "submissions" INTEGER NOT NULL DEFAULT 0,
    "confirmations" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CareersMetric_pkey" PRIMARY KEY ("organizationId","day","jobId")
);

-- Defensa en profundidad: contadores nunca negativos.
ALTER TABLE "CareersMetric" ADD CONSTRAINT "CareersMetric_counters_check"
  CHECK ("pageViews" >= 0 AND "applyStarts" >= 0 AND "submissions" >= 0 AND "confirmations" >= 0);

-- CreateIndex
CREATE INDEX "CareersMetric_day_idx" ON "CareersMetric"("day");

-- AddForeignKey
ALTER TABLE "CareersMetric" ADD CONSTRAINT "CareersMetric_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
