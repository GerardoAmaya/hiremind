-- F7 · Informe y cierre. Solo agrega (compatible hacia atrás): columnas nuevas con valor por
-- defecto en Organization e Interview, un enum y dos tablas nuevas.

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'GENERATING', 'READY', 'FAILED');

-- AlterTable
ALTER TABLE "Interview" ADD COLUMN     "dataDeletionRequestedAt" TIMESTAMPTZ(3),
ADD COLUMN     "dataPurgedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "candidateFeedback" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "retentionDays" INTEGER NOT NULL DEFAULT 90;

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "parts" JSONB NOT NULL DEFAULT '[]',
    "computedScore" DOUBLE PRECISION,
    "score" DOUBLE PRECISION,
    "renormalized" BOOLEAN NOT NULL DEFAULT false,
    "missingParts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "aiVerdict" TEXT,
    "verdict" TEXT,
    "verdictAdjusted" BOOLEAN NOT NULL DEFAULT false,
    "verdictClamped" BOOLEAN NOT NULL DEFAULT false,
    "needsHumanReview" BOOLEAN NOT NULL DEFAULT false,
    "reviewReasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "narrative" JSONB,
    "narrativeError" TEXT,
    "promptRef" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "aiCallIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "discardedEvidence" INTEGER NOT NULL DEFAULT 0,
    "candidateFeedback" JSONB,
    "candidateFeedbackState" TEXT NOT NULL DEFAULT 'none',
    "candidateFeedbackRef" TEXT,
    "failureReason" TEXT,
    "leaseUntil" TIMESTAMPTZ(3),
    "generatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoreOverride" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "actorId" UUID,
    "target" TEXT NOT NULL,
    "fromScore" DOUBLE PRECISION,
    "toScore" DOUBLE PRECISION,
    "fromVerdict" TEXT,
    "toVerdict" TEXT,
    "reason" TEXT NOT NULL,
    "reportVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoreOverride_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Report_interviewId_key" ON "Report"("interviewId");

-- CreateIndex
CREATE INDEX "Report_organizationId_createdAt_idx" ON "Report"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Report_organizationId_id_key" ON "Report"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Report_organizationId_interviewId_key" ON "Report"("organizationId", "interviewId");

-- CreateIndex
CREATE INDEX "ScoreOverride_reportId_createdAt_idx" ON "ScoreOverride"("reportId", "createdAt");

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreOverride" ADD CONSTRAINT "ScoreOverride_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreOverride" ADD CONSTRAINT "ScoreOverride_organizationId_reportId_fkey" FOREIGN KEY ("organizationId", "reportId") REFERENCES "Report"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreOverride" ADD CONSTRAINT "ScoreOverride_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Invariantes que la base garantiza aunque la app tuviera un bug.
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_retention_check" CHECK ("retentionDays" BETWEEN 7 AND 730);
ALTER TABLE "Report" ADD CONSTRAINT "Report_counters_check" CHECK ("attempt" >= 1 AND "version" >= 1 AND "discardedEvidence" >= 0);
ALTER TABLE "Report" ADD CONSTRAINT "Report_score_check" CHECK (
  ("computedScore" IS NULL OR "computedScore" BETWEEN 0 AND 100)
  AND ("score" IS NULL OR "score" BETWEEN 0 AND 100)
);
ALTER TABLE "Report" ADD CONSTRAINT "Report_verdict_check" CHECK (
  ("aiVerdict" IS NULL OR "aiVerdict" IN ('STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE'))
  AND ("verdict" IS NULL OR "verdict" IN ('STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE'))
);
ALTER TABLE "Report" ADD CONSTRAINT "Report_feedback_state_check" CHECK ("candidateFeedbackState" IN ('none', 'pending', 'ready', 'failed'));
ALTER TABLE "Report" ADD CONSTRAINT "Report_json_check" CHECK (jsonb_typeof("parts") = 'array');
ALTER TABLE "Report" ADD CONSTRAINT "Report_size_check" CHECK (
  octet_length("parts"::text) <= 16384
  AND octet_length(COALESCE("narrative"::text, '')) <= 131072
  AND octet_length(COALESCE("candidateFeedback"::text, '')) <= 16384
);
ALTER TABLE "ScoreOverride" ADD CONSTRAINT "ScoreOverride_target_check" CHECK ("target" IN ('behavioral', 'tests', 'review', 'defense', 'verdict'));
ALTER TABLE "ScoreOverride" ADD CONSTRAINT "ScoreOverride_values_check" CHECK (
  ("fromScore" IS NULL OR "fromScore" BETWEEN 0 AND 100)
  AND ("toScore" IS NULL OR "toScore" BETWEEN 0 AND 100)
  AND ("fromVerdict" IS NULL OR "fromVerdict" IN ('STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE'))
  AND ("toVerdict" IS NULL OR "toVerdict" IN ('STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE'))
  AND "reportVersion" >= 1
  AND char_length("reason") BETWEEN 10 AND 1000
);
