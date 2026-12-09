-- Notificaciones del reclutador (campana). Solo agrega enums y una tabla nueva: compatible hacia
-- atrás (la versión anterior de la API no la conoce y no la toca durante el despliegue).

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('APPLICATION_RECEIVED', 'BEHAVIORAL_COMPLETED', 'CHALLENGE_SUBMITTED', 'GRADE_READY', 'REPORT_READY', 'EVALUATION_FAILED');

-- CreateEnum
CREATE TYPE "NotificationEntity" AS ENUM ('INTERVIEW', 'APPLICATION');

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "entityType" "NotificationEntity" NOT NULL,
    "entityId" UUID NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_organizationId_userId_createdAt_id_idx" ON "Notification"("organizationId", "userId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Defensa en profundidad: params es un objeto JSON y de tamaño acotado (nunca un volcado).
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_params_check"
  CHECK (jsonb_typeof("params") = 'object' AND pg_column_size("params") <= 2048);
