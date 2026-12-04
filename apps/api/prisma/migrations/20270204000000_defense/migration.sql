-- F6 · Defensa. Solo agrega (compatible hacia atrás): un enum y dos tablas nuevas. La entrevista
-- reutiliza sus estados (DEFENSE -> EVALUATING) y la evaluación de la ronda DEFENSE va en la tabla
-- Evaluation de F3.

-- CreateEnum
CREATE TYPE "DefenseBankStatus" AS ENUM ('PENDING', 'GENERATING', 'READY', 'UNAVAILABLE');

-- CreateTable
CREATE TABLE "DefenseBank" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "status" "DefenseBankStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "mode" TEXT NOT NULL,
    "personaKind" TEXT NOT NULL,
    "questions" JSONB NOT NULL DEFAULT '[]',
    "snapshotKey" TEXT,
    "snapshotFiles" JSONB NOT NULL DEFAULT '[]',
    "headSha" TEXT,
    "promptRef" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "aiCallIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "discarded" INTEGER NOT NULL DEFAULT 0,
    "failureReason" TEXT,
    "generatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DefenseBank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DefenseHighlight" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "voiceSessionId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "questionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "path" TEXT,
    "startLine" INTEGER,
    "endLine" INTEGER,
    "ref" TEXT,
    "atMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DefenseHighlight_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DefenseBank_interviewId_key" ON "DefenseBank"("interviewId");
CREATE INDEX "DefenseBank_organizationId_createdAt_idx" ON "DefenseBank"("organizationId", "createdAt");
CREATE UNIQUE INDEX "DefenseBank_organizationId_id_key" ON "DefenseBank"("organizationId", "id");
CREATE UNIQUE INDEX "DefenseBank_organizationId_interviewId_key" ON "DefenseBank"("organizationId", "interviewId");
CREATE INDEX "DefenseHighlight_voiceSessionId_idx" ON "DefenseHighlight"("voiceSessionId");
CREATE UNIQUE INDEX "DefenseHighlight_roundId_seq_key" ON "DefenseHighlight"("roundId", "seq");

-- AddForeignKey (compuestas con organizationId: la base rechaza cruzar empresas)
ALTER TABLE "DefenseBank" ADD CONSTRAINT "DefenseBank_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DefenseBank" ADD CONSTRAINT "DefenseBank_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DefenseHighlight" ADD CONSTRAINT "DefenseHighlight_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DefenseHighlight" ADD CONSTRAINT "DefenseHighlight_organizationId_roundId_fkey" FOREIGN KEY ("organizationId", "roundId") REFERENCES "Round"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DefenseHighlight" ADD CONSTRAINT "DefenseHighlight_organizationId_voiceSessionId_fkey" FOREIGN KEY ("organizationId", "voiceSessionId") REFERENCES "VoiceSession"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariantes que la base garantiza aunque la app tuviera un bug.
ALTER TABLE "DefenseBank" ADD CONSTRAINT "DefenseBank_attempt_check" CHECK ("attempt" >= 1 AND "discarded" >= 0);
ALTER TABLE "DefenseBank" ADD CONSTRAINT "DefenseBank_mode_check" CHECK ("mode" IN ('code', 'evidence'));
ALTER TABLE "DefenseBank" ADD CONSTRAINT "DefenseBank_persona_check" CHECK ("personaKind" IN ('tech_lead', 'cfo', 'control_owner', 'stakeholder', 'hr_counterpart'));
ALTER TABLE "DefenseBank" ADD CONSTRAINT "DefenseBank_json_check" CHECK (jsonb_typeof("questions") = 'array' AND jsonb_typeof("snapshotFiles") = 'array');
ALTER TABLE "DefenseBank" ADD CONSTRAINT "DefenseBank_size_check" CHECK (
  octet_length("questions"::text) <= 262144 AND octet_length("snapshotFiles"::text) <= 65536
);
ALTER TABLE "DefenseHighlight" ADD CONSTRAINT "DefenseHighlight_shape_check" CHECK (
  "seq" >= 0 AND "atMs" >= 0
  AND (
    ("kind" = 'code' AND "path" IS NOT NULL AND "startLine" >= 1 AND "endLine" >= "startLine" AND "ref" IS NULL)
    OR ("kind" = 'evidence' AND "ref" IS NOT NULL AND "path" IS NULL AND "startLine" IS NULL AND "endLine" IS NULL)
  )
);
ALTER TABLE "DefenseHighlight" ADD CONSTRAINT "DefenseHighlight_size_check" CHECK (
  octet_length("questionId") <= 8 AND octet_length(COALESCE("path", '')) <= 400 AND octet_length(COALESCE("ref", '')) <= 80
);
