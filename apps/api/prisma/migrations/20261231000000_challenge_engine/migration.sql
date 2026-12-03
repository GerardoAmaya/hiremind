-- CreateEnum
CREATE TYPE "ChallengeType" AS ENUM ('CODE', 'CASE', 'DELIVERABLE');

-- CreateEnum
CREATE TYPE "ChallengeStatus" AS ENUM ('GENERATING', 'VALIDATING', 'READY_FOR_REVIEW', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "RunnerPurpose" AS ENUM ('VALIDATE_REFERENCE', 'VALIDATE_TEMPLATE', 'GRADE');

-- CreateEnum
CREATE TYPE "RunnerOutcome" AS ENUM ('PENDING', 'COMPLETED', 'ERROR');

-- CreateTable
CREATE TABLE "Challenge" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "type" "ChallengeType" NOT NULL DEFAULT 'CODE',
    "template" "ChallengeKind" NOT NULL,
    "templateSource" JSONB NOT NULL,
    "status" "ChallengeStatus" NOT NULL DEFAULT 'GENERATING',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT,
    "businessContext" TEXT,
    "stories" JSONB NOT NULL DEFAULT '[]',
    "contract" JSONB NOT NULL DEFAULT '[]',
    "hiddenTestNames" JSONB NOT NULL DEFAULT '[]',
    "testsKey" TEXT,
    "referenceKey" TEXT,
    "templateKey" TEXT,
    "promptVersion" TEXT,
    "model" TEXT,
    "failureReason" TEXT,
    "lastFeedback" TEXT,
    "publishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Challenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChallengeRun" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "purpose" "RunnerPurpose" NOT NULL,
    "generation" INTEGER NOT NULL,
    "outcome" "RunnerOutcome" NOT NULL DEFAULT 'PENDING',
    "errorCode" TEXT,
    "passed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "ok" BOOLEAN,
    "results" JSONB,
    "logTail" TEXT NOT NULL DEFAULT '',
    "durationMs" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ChallengeRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateRepo" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "githubUsername" TEXT,
    "repoFullName" TEXT,
    "repoUrl" TEXT,
    "defaultBranch" TEXT,
    "baseSha" TEXT,
    "startedAt" TIMESTAMPTZ(3),
    "deadlineAt" TIMESTAMPTZ(3),
    "writeRevokedAt" TIMESTAMPTZ(3),
    "submittedAt" TIMESTAMPTZ(3),
    "submittedSha" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CandidateRepo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "candidateRepoId" UUID NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "sha" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL,
    "late" BOOLEAN NOT NULL,
    "commitCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "deliveryId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("deliveryId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Challenge_jobId_key" ON "Challenge"("jobId");

-- CreateIndex
CREATE INDEX "Challenge_organizationId_createdAt_idx" ON "Challenge"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Challenge_organizationId_id_key" ON "Challenge"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Challenge_organizationId_jobId_key" ON "Challenge"("organizationId", "jobId");

-- CreateIndex
CREATE INDEX "ChallengeRun_challengeId_generation_idx" ON "ChallengeRun"("challengeId", "generation");

-- CreateIndex
CREATE UNIQUE INDEX "ChallengeRun_organizationId_id_key" ON "ChallengeRun"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRepo_interviewId_key" ON "CandidateRepo"("interviewId");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRepo_roundId_key" ON "CandidateRepo"("roundId");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRepo_repoFullName_key" ON "CandidateRepo"("repoFullName");

-- CreateIndex
CREATE INDEX "CandidateRepo_organizationId_createdAt_idx" ON "CandidateRepo"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRepo_organizationId_id_key" ON "CandidateRepo"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRepo_organizationId_roundId_key" ON "CandidateRepo"("organizationId", "roundId");

-- CreateIndex
CREATE UNIQUE INDEX "PushEvent_deliveryId_key" ON "PushEvent"("deliveryId");

-- CreateIndex
CREATE INDEX "PushEvent_candidateRepoId_receivedAt_idx" ON "PushEvent"("candidateRepoId", "receivedAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_receivedAt_idx" ON "WebhookDelivery"("receivedAt");

-- AddForeignKey
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_organizationId_jobId_fkey" FOREIGN KEY ("organizationId", "jobId") REFERENCES "Job"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChallengeRun" ADD CONSTRAINT "ChallengeRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChallengeRun" ADD CONSTRAINT "ChallengeRun_organizationId_challengeId_fkey" FOREIGN KEY ("organizationId", "challengeId") REFERENCES "Challenge"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRepo" ADD CONSTRAINT "CandidateRepo_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRepo" ADD CONSTRAINT "CandidateRepo_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRepo" ADD CONSTRAINT "CandidateRepo_organizationId_roundId_fkey" FOREIGN KEY ("organizationId", "roundId") REFERENCES "Round"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRepo" ADD CONSTRAINT "CandidateRepo_organizationId_challengeId_fkey" FOREIGN KEY ("organizationId", "challengeId") REFERENCES "Challenge"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushEvent" ADD CONSTRAINT "PushEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushEvent" ADD CONSTRAINT "PushEvent_organizationId_candidateRepoId_fkey" FOREIGN KEY ("organizationId", "candidateRepoId") REFERENCES "CandidateRepo"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariantes que la base garantiza aunque la app tuviera un bug.
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_counters_check" CHECK ("attempt" >= 0 AND "generation" >= 0);
ALTER TABLE "ChallengeRun" ADD CONSTRAINT "ChallengeRun_counts_check" CHECK ("passed" >= 0 AND "failed" >= 0 AND "generation" > 0);
ALTER TABLE "CandidateRepo" ADD CONSTRAINT "CandidateRepo_repo_check" CHECK ("repoFullName" IS NULL OR "repoFullName" = lower("repoFullName"));
ALTER TABLE "CandidateRepo" ADD CONSTRAINT "CandidateRepo_deadline_check" CHECK ("deadlineAt" IS NULL OR ("startedAt" IS NOT NULL AND "deadlineAt" > "startedAt"));
ALTER TABLE "PushEvent" ADD CONSTRAINT "PushEvent_sha_check" CHECK ("sha" ~ '^[0-9a-f]{40}$' AND "commitCount" >= 0);
