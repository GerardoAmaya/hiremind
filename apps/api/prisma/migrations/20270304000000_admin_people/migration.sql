-- F8 · Personas (panel de la plataforma). Solo agrega (compatible hacia atrás): columnas opcionales
-- o con valor por defecto en User, y PlatformAuditLog acepta entradas sobre una cuenta (sin empresa).

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "hasPassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "suspendedAt" TIMESTAMPTZ(3),
ADD COLUMN     "suspendedReason" TEXT;

-- Motivo acotado (el mismo rango que valida el contrato) y coherente con la suspensión.
ALTER TABLE "User" ADD CONSTRAINT "User_suspension_check"
  CHECK (("suspendedAt" IS NULL AND "suspendedReason" IS NULL)
    OR ("suspendedAt" IS NOT NULL AND "suspendedReason" IS NOT NULL AND char_length("suspendedReason") <= 500));

-- AlterTable
ALTER TABLE "PlatformAuditLog" ADD COLUMN     "targetUserId" UUID,
ALTER COLUMN "organizationId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "PlatformAuditLog_targetUserId_createdAt_idx" ON "PlatformAuditLog"("targetUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "PlatformAuditLog" ADD CONSTRAINT "PlatformAuditLog_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
