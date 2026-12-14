-- CreateEnum
CREATE TYPE "JobRepoStatus" AS ENUM ('PENDING', 'SYNCED', 'FAILED');

-- CreateTable
CREATE TABLE "OrgTemplate" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repoId" BIGINT NOT NULL,
    "repoFullName" TEXT NOT NULL,
    "defaultBranch" TEXT NOT NULL,
    "lastValidatedSha" TEXT,
    "lastValidation" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrgTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobRepository" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "installationId" BIGINT NOT NULL,
    "owner" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "repoId" BIGINT,
    "status" "JobRepoStatus" NOT NULL DEFAULT 'PENDING',
    "errorCode" TEXT,
    "lastSyncedSha" TEXT,
    "contentHash" TEXT,
    "treeKey" TEXT,
    "lastSyncedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JobRepository_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrgTemplate_organizationId_idx" ON "OrgTemplate"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "OrgTemplate_organizationId_repoId_key" ON "OrgTemplate"("organizationId", "repoId");

-- CreateIndex
CREATE INDEX "JobRepository_organizationId_idx" ON "JobRepository"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "JobRepository_organizationId_jobId_key" ON "JobRepository"("organizationId", "jobId");

-- AddForeignKey
ALTER TABLE "OrgTemplate" ADD CONSTRAINT "OrgTemplate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobRepository" ADD CONSTRAINT "JobRepository_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobRepository" ADD CONSTRAINT "JobRepository_organizationId_jobId_fkey" FOREIGN KEY ("organizationId", "jobId") REFERENCES "Job"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Compatibilidad: el repo base único de cada conexión pasa a ser la primera plantilla importada.
INSERT INTO "OrgTemplate" ("id", "organizationId", "repoId", "repoFullName", "defaultBranch", "lastValidatedSha", "lastValidation", "updatedAt")
SELECT gen_random_uuid(), "organizationId", "repoId", "repoFullName", "defaultBranch", "lastValidatedSha", "lastValidation", CURRENT_TIMESTAMP
FROM "GithubConnection"
WHERE "repoId" IS NOT NULL AND "repoFullName" IS NOT NULL AND "defaultBranch" IS NOT NULL
ON CONFLICT DO NOTHING;
