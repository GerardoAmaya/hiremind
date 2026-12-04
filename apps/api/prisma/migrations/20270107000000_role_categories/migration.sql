-- F4.5 · Categorías de puesto, retos QA y PRODUCT. Solo agrega (compatible hacia atrás): valores
-- de enum nuevos, columnas con default o nulas y una tabla nueva. Ningún valor nuevo se usa en esta
-- misma migración (ALTER TYPE ... ADD VALUE no puede usarse en la transacción que lo crea).

-- AlterEnum
ALTER TYPE "ChallengeKind" ADD VALUE 'QA';
ALTER TYPE "ChallengeKind" ADD VALUE 'PRODUCT';

-- AlterEnum
ALTER TYPE "RunnerPurpose" ADD VALUE 'VALIDATE_QA';

-- CreateEnum
CREATE TYPE "JobCategory" AS ENUM ('ENGINEERING', 'QA', 'PRODUCT', 'AUDIT', 'ACCOUNTING', 'HR');

-- AlterTable: las vacantes existentes son de ingeniería.
ALTER TABLE "Job" ADD COLUMN "category" "JobCategory" NOT NULL DEFAULT 'ENGINEERING';

-- AlterTable
ALTER TABLE "Challenge" ADD COLUMN "bugsKey" TEXT,
ADD COLUMN "qaBugs" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "productCase" JSONB;

-- CreateTable
CREATE TABLE "Deliverable" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "content" JSONB,
    "savedAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "deadlineAt" TIMESTAMPTZ(3) NOT NULL,
    "submittedAt" TIMESTAMPTZ(3),
    "autoSubmitted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Deliverable_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Deliverable_interviewId_key" ON "Deliverable"("interviewId");

-- CreateIndex
CREATE UNIQUE INDEX "Deliverable_roundId_key" ON "Deliverable"("roundId");

-- CreateIndex
CREATE INDEX "Deliverable_organizationId_createdAt_idx" ON "Deliverable"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Deliverable_organizationId_id_key" ON "Deliverable"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Deliverable_organizationId_roundId_key" ON "Deliverable"("organizationId", "roundId");

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_organizationId_roundId_fkey" FOREIGN KEY ("organizationId", "roundId") REFERENCES "Round"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_organizationId_challengeId_fkey" FOREIGN KEY ("organizationId", "challengeId") REFERENCES "Challenge"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invariantes que la base garantiza aunque la app tuviera un bug.
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_deadline_check" CHECK ("deadlineAt" > "startedAt");
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_submitted_check" CHECK ("submittedAt" IS NULL OR "submittedAt" >= "startedAt");
-- Tope de tamaño del borrador (DELIVERABLE_MAX_BYTES = 64 KiB; margen por la serialización de jsonb).
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_content_size_check" CHECK ("content" IS NULL OR octet_length("content"::text) <= 131072);
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_qa_bugs_check" CHECK (jsonb_typeof("qaBugs") = 'array');
