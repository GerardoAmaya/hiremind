-- F4.6 · Repo base propio de la empresa. Solo agrega (compatible hacia atrás): dos enums, una
-- tabla nueva y columnas opcionales en CandidateRepo (NULL = repo en la organización de HireMind).

-- CreateEnum
CREATE TYPE "GithubConnectionStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "CandidateRepoHome" AS ENUM ('HIREMIND', 'ORG');

-- AlterTable
ALTER TABLE "CandidateRepo" ADD COLUMN     "installationId" BIGINT,
ADD COLUMN     "owner" TEXT,
ADD COLUMN     "repoId" BIGINT;

-- CreateTable
CREATE TABLE "GithubConnection" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "installationId" BIGINT NOT NULL,
    "accountLogin" TEXT NOT NULL,
    "accountType" TEXT NOT NULL,
    "status" "GithubConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "candidateRepoHome" "CandidateRepoHome" NOT NULL DEFAULT 'HIREMIND',
    "repoId" BIGINT,
    "repoFullName" TEXT,
    "defaultBranch" TEXT,
    "lastValidatedSha" TEXT,
    "lastValidation" JSONB,
    "connectedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "GithubConnection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GithubConnection_accountType_check" CHECK ("accountType" IN ('Organization', 'User'))
);

-- CreateIndex
CREATE UNIQUE INDEX "GithubConnection_organizationId_key" ON "GithubConnection"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "GithubConnection_installationId_key" ON "GithubConnection"("installationId");

-- CreateIndex
CREATE UNIQUE INDEX "GithubConnection_organizationId_id_key" ON "GithubConnection"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "GithubConnection" ADD CONSTRAINT "GithubConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
