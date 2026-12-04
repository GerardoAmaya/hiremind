-- F5 · Calificación. Solo agrega (compatible hacia atrás): columnas con default o nulas en tablas
-- existentes, un enum y dos tablas nuevas.

-- AlterTable: publicar el code review como PR (por empresa, apagado por defecto).
ALTER TABLE "Organization" ADD COLUMN "postReviewToPr" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable: correlación de llamadas de IA (p. ej. `grade:<id>`), sin PII.
ALTER TABLE "AiCall" ADD COLUMN "correlationId" TEXT;
CREATE INDEX "AiCall_organizationId_correlationId_idx" ON "AiCall"("organizationId", "correlationId");

-- CreateEnum
CREATE TYPE "GradeStatus" AS ENUM ('PENDING', 'RUNNING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "Grade" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "template" "ChallengeKind" NOT NULL,
    "status" "GradeStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "score" DOUBLE PRECISION,
    "parts" JSONB NOT NULL DEFAULT '[]',
    "tests" JSONB,
    "staticPart" JSONB,
    "review" JSONB,
    "qa" JSONB,
    "rubric" JSONB,
    "casePart" JSONB,
    "diff" JSONB,
    "runId" UUID,
    "runDispatchedAt" TIMESTAMPTZ(3),
    "leaseUntil" TIMESTAMPTZ(3),
    "baseSha" TEXT,
    "headSha" TEXT,
    "promptVersions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "aiCallIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "discardedEvidence" INTEGER NOT NULL DEFAULT 0,
    "failureReason" TEXT,
    "events" JSONB NOT NULL DEFAULT '[]',
    "eventSeq" INTEGER NOT NULL DEFAULT 0,
    "prNumber" INTEGER,
    "prUrl" TEXT,
    "reviewPostedAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Grade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CodeReviewComment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "gradeId" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "path" TEXT NOT NULL,
    "line" INTEGER NOT NULL,
    "severity" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "suggestion" TEXT,
    "postedToPr" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodeReviewComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Grade_interviewId_key" ON "Grade"("interviewId");
CREATE INDEX "Grade_organizationId_createdAt_idx" ON "Grade"("organizationId", "createdAt");
CREATE UNIQUE INDEX "Grade_organizationId_id_key" ON "Grade"("organizationId", "id");
CREATE UNIQUE INDEX "Grade_organizationId_interviewId_key" ON "Grade"("organizationId", "interviewId");
CREATE INDEX "CodeReviewComment_gradeId_attempt_idx" ON "CodeReviewComment"("gradeId", "attempt");

-- AddForeignKey (compuestas con organizationId: la base rechaza cruzar empresas)
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_organizationId_challengeId_fkey" FOREIGN KEY ("organizationId", "challengeId") REFERENCES "Challenge"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CodeReviewComment" ADD CONSTRAINT "CodeReviewComment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CodeReviewComment" ADD CONSTRAINT "CodeReviewComment_organizationId_gradeId_fkey" FOREIGN KEY ("organizationId", "gradeId") REFERENCES "Grade"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariantes que la base garantiza aunque la app tuviera un bug.
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_attempt_check" CHECK ("attempt" >= 1);
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_score_check" CHECK ("score" IS NULL OR ("score" >= 0 AND "score" <= 100));
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_counters_check" CHECK ("discardedEvidence" >= 0 AND "eventSeq" >= 0);
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_json_check" CHECK (jsonb_typeof("parts") = 'array' AND jsonb_typeof("events") = 'array');
-- El diff y las partes se acotan en la app; la base pone un techo duro.
ALTER TABLE "Grade" ADD CONSTRAINT "Grade_size_check" CHECK (
  octet_length(COALESCE("diff"::text, '')) <= 2097152
  AND octet_length(COALESCE("review"::text, '')) <= 262144
  AND octet_length(COALESCE("tests"::text, '')) <= 262144
  AND octet_length(COALESCE("staticPart"::text, '')) <= 262144
  AND octet_length(COALESCE("qa"::text, '')) <= 262144
  AND octet_length(COALESCE("rubric"::text, '')) <= 262144
  AND octet_length(COALESCE("casePart"::text, '')) <= 262144
  AND octet_length("events"::text) <= 262144
);
ALTER TABLE "CodeReviewComment" ADD CONSTRAINT "CodeReviewComment_line_check" CHECK ("line" >= 1 AND "attempt" >= 1);
ALTER TABLE "CodeReviewComment" ADD CONSTRAINT "CodeReviewComment_size_check" CHECK (
  octet_length("path") <= 1200 AND octet_length("title") <= 600 AND octet_length("body") <= 6000
  AND octet_length("quote") <= 1500 AND octet_length(COALESCE("suggestion", '')) <= 8000
);
