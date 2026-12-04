-- F8 · Panel de la plataforma, cuotas por empresa y demo público. Solo agrega (compatible hacia
-- atrás): columnas opcionales o con valor por defecto en Organization y dos tablas nuevas.

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "suspendedAt" TIMESTAMPTZ(3),
ADD COLUMN     "interviewsPerDayLimit" INTEGER,
ADD COLUMN     "aiMonthlyBudgetUsd" DECIMAL(10,2),
ADD COLUMN     "aiBudgetWarnedMonth" TEXT,
ADD COLUMN     "aiBudgetExceededMonth" TEXT,
ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "demoExpiresAt" TIMESTAMPTZ(3),
ADD COLUMN     "demoLiveRoundsUsed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "demoMeta" JSONB;

-- Rangos de las cuotas (los mismos que valida el contrato) y coherencia de la demo.
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_interviewsPerDayLimit_check"
  CHECK ("interviewsPerDayLimit" IS NULL OR "interviewsPerDayLimit" BETWEEN 0 AND 1000);
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_aiMonthlyBudgetUsd_check"
  CHECK ("aiMonthlyBudgetUsd" IS NULL OR "aiMonthlyBudgetUsd" BETWEEN 0 AND 1000);
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_demo_check"
  CHECK (("isDemo" = false AND "demoExpiresAt" IS NULL) OR ("isDemo" = true AND "demoExpiresAt" IS NOT NULL));
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_demoLiveRoundsUsed_check"
  CHECK ("demoLiveRoundsUsed" BETWEEN 0 AND 10);

-- CreateTable
CREATE TABLE "PlatformAuditLog" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoStart" (
    "id" UUID NOT NULL,
    "ipHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemoStart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlatformAuditLog_createdAt_idx" ON "PlatformAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "PlatformAuditLog_organizationId_createdAt_idx" ON "PlatformAuditLog"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "DemoStart_ipHash_createdAt_idx" ON "DemoStart"("ipHash", "createdAt");

-- CreateIndex
CREATE INDEX "DemoStart_createdAt_idx" ON "DemoStart"("createdAt");

-- AddForeignKey
ALTER TABLE "PlatformAuditLog" ADD CONSTRAINT "PlatformAuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformAuditLog" ADD CONSTRAINT "PlatformAuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
