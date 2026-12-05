-- Careers (1/2): página pública de empleos y aplicaciones. Solo agrega (compatible hacia atrás):
-- enums nuevos, columnas con valor por defecto y una tabla nueva. El slug público de la empresa
-- reutiliza Organization.slug (ya único y generado desde el nombre).

-- CreateEnum
CREATE TYPE "CandidateSource" AS ENUM ('MANUAL', 'APPLICATION');

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('PENDING_CONFIRMATION', 'NEW', 'REVIEWED', 'INVITED', 'REJECTED');

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "published" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Candidate" ADD COLUMN     "source" "CandidateSource" NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "Application" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "candidateId" UUID,
    "interviewId" UUID,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "links" TEXT[],
    "motivation" TEXT,
    "locale" "Locale" NOT NULL DEFAULT 'es',
    "cvKey" TEXT,
    "cvSizeBytes" INTEGER,
    "consentVersion" TEXT NOT NULL,
    "consentedAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmTokenHash" TEXT,
    "confirmExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),
    "deletionTokenHash" TEXT NOT NULL,
    "profileDeferred" BOOLEAN NOT NULL DEFAULT false,
    "reviewedAt" TIMESTAMPTZ(3),
    "decidedAt" TIMESTAMPTZ(3),
    "decidedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- Topes de la base iguales a los del contrato (defensa en profundidad) y coherencia de estados:
-- confirmada = tiene fecha de confirmación y ya no guarda el token de confirmación.
ALTER TABLE "Application" ADD CONSTRAINT "Application_bounds_check"
  CHECK (char_length("name") BETWEEN 1 AND 120
    AND char_length("email") <= 254
    AND ("motivation" IS NULL OR char_length("motivation") <= 1000)
    AND cardinality("links") <= 3
    AND ("cvSizeBytes" IS NULL OR "cvSizeBytes" BETWEEN 1 AND 5242880)
    AND (("status" = 'PENDING_CONFIRMATION' AND "confirmedAt" IS NULL)
      OR ("status" <> 'PENDING_CONFIRMATION' AND "confirmedAt" IS NOT NULL AND "confirmTokenHash" IS NULL)));

-- CreateIndex
CREATE UNIQUE INDEX "Application_confirmTokenHash_key" ON "Application"("confirmTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "Application_deletionTokenHash_key" ON "Application"("deletionTokenHash");

-- CreateIndex
CREATE INDEX "Application_organizationId_status_createdAt_idx" ON "Application"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Application_organizationId_candidateId_idx" ON "Application"("organizationId", "candidateId");

-- CreateIndex
CREATE INDEX "Application_status_confirmExpiresAt_idx" ON "Application"("status", "confirmExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Application_organizationId_jobId_email_key" ON "Application"("organizationId", "jobId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "Application_organizationId_id_key" ON "Application"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_organizationId_jobId_fkey" FOREIGN KEY ("organizationId", "jobId") REFERENCES "Job"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_organizationId_candidateId_fkey" FOREIGN KEY ("organizationId", "candidateId") REFERENCES "Candidate"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
