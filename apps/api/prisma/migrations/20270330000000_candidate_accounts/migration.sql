-- Cuentas de candidato (1/2). Solo agrega (compatible hacia atrás): tres tablas nuevas sin empresa
-- y columnas NULL en Application (la versión anterior de la API las ignora).

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "candidateAccountId" UUID,
ADD COLUMN     "jobTitleSnapshot" TEXT,
ADD COLUMN     "organizationNameSnapshot" TEXT,
ADD COLUMN     "organizationSlugSnapshot" TEXT;

-- CreateTable
CREATE TABLE "CandidateAccount" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerifiedAt" TIMESTAMPTZ(3) NOT NULL,
    "googleSubject" TEXT,
    "hasEmailSignIn" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "location" TEXT,
    "headline" TEXT,
    "summary" TEXT,
    "links" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "locale" "Locale" NOT NULL DEFAULT 'es',
    "cvKey" TEXT,
    "cvSizeBytes" INTEGER,
    "cvUploadedAt" TIMESTAMPTZ(3),
    "consentVersion" TEXT NOT NULL,
    "consentedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CandidateAccount_pkey" PRIMARY KEY ("id")
);

-- Topes de la base iguales a los del contrato (defensa en profundidad).
ALTER TABLE "CandidateAccount" ADD CONSTRAINT "CandidateAccount_bounds_check"
  CHECK (char_length("email") BETWEEN 3 AND 254
    AND "email" = lower("email")
    AND char_length("name") BETWEEN 1 AND 120
    AND ("phone" IS NULL OR char_length("phone") <= 32)
    AND ("location" IS NULL OR char_length("location") <= 120)
    AND ("headline" IS NULL OR char_length("headline") <= 160)
    AND ("summary" IS NULL OR char_length("summary") <= 2000)
    AND cardinality("links") <= 3
    AND cardinality("languages") <= 10
    AND ("cvSizeBytes" IS NULL OR "cvSizeBytes" BETWEEN 1 AND 5242880)
    AND (("cvKey" IS NULL) = ("cvSizeBytes" IS NULL)));

-- CreateTable
CREATE TABLE "CandidateRefreshToken" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "familyId" UUID NOT NULL,
    "candidateAccountId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "replacedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateRefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateMagicLink" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "locale" "Locale" NOT NULL DEFAULT 'es',
    "consentVersion" TEXT NOT NULL,
    "returnTo" TEXT,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateMagicLink_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CandidateMagicLink" ADD CONSTRAINT "CandidateMagicLink_bounds_check"
  CHECK (char_length("email") <= 254 AND ("returnTo" IS NULL OR char_length("returnTo") <= 512));

-- CreateIndex
CREATE INDEX "Application_candidateAccountId_createdAt_idx" ON "Application"("candidateAccountId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateAccount_email_key" ON "CandidateAccount"("email");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateAccount_googleSubject_key" ON "CandidateAccount"("googleSubject");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRefreshToken_tokenHash_key" ON "CandidateRefreshToken"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRefreshToken_replacedById_key" ON "CandidateRefreshToken"("replacedById");

-- CreateIndex
CREATE INDEX "CandidateRefreshToken_familyId_idx" ON "CandidateRefreshToken"("familyId");

-- CreateIndex
CREATE INDEX "CandidateRefreshToken_candidateAccountId_idx" ON "CandidateRefreshToken"("candidateAccountId");

-- CreateIndex
CREATE INDEX "CandidateRefreshToken_expiresAt_idx" ON "CandidateRefreshToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateMagicLink_tokenHash_key" ON "CandidateMagicLink"("tokenHash");

-- CreateIndex
CREATE INDEX "CandidateMagicLink_email_idx" ON "CandidateMagicLink"("email");

-- CreateIndex
CREATE INDEX "CandidateMagicLink_expiresAt_idx" ON "CandidateMagicLink"("expiresAt");

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_candidateAccountId_fkey" FOREIGN KEY ("candidateAccountId") REFERENCES "CandidateAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRefreshToken" ADD CONSTRAINT "CandidateRefreshToken_candidateAccountId_fkey" FOREIGN KEY ("candidateAccountId") REFERENCES "CandidateAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRefreshToken" ADD CONSTRAINT "CandidateRefreshToken_replacedById_fkey" FOREIGN KEY ("replacedById") REFERENCES "CandidateRefreshToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;
