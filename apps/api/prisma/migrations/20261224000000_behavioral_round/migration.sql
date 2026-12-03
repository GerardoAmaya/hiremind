-- CreateEnum
CREATE TYPE "RoundType" AS ENUM ('BEHAVIORAL', 'CHALLENGE', 'DEFENSE');

-- CreateEnum
CREATE TYPE "RoundStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'EVALUATING', 'EVALUATED', 'FAILED');

-- CreateEnum
CREATE TYPE "VoiceSessionStatus" AS ENUM ('ISSUED', 'ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "VoiceEndReason" AS ENUM ('completed', 'candidate_finished', 'time_limit', 'disconnected', 'provider_error');

-- CreateTable
CREATE TABLE "Round" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "type" "RoundType" NOT NULL,
    "status" "RoundStatus" NOT NULL DEFAULT 'PENDING',
    "startedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "score" DOUBLE PRECISION,
    "evalGeneration" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Round_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceSession" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "ticketHash" TEXT NOT NULL,
    "status" "VoiceSessionStatus" NOT NULL DEFAULT 'ISSUED',
    "provider" TEXT,
    "model" TEXT,
    "endReason" "VoiceEndReason",
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "latencyP50Ms" INTEGER,
    "latencyP95Ms" INTEGER,
    "latencySamples" INTEGER NOT NULL DEFAULT 0,
    "timelineOffsetMs" INTEGER NOT NULL DEFAULT 0,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redeemedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "VoiceSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TranscriptSegment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "voiceSessionId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "speaker" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "language" "Locale" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TranscriptSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recording" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "voiceSessionId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "deleteAfter" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Recording_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evaluation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "result" JSONB NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptRef" TEXT NOT NULL,
    "discardedEvidence" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evaluation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Round_organizationId_createdAt_idx" ON "Round"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Round_interviewId_type_key" ON "Round"("interviewId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "Round_organizationId_id_key" ON "Round"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceSession_ticketHash_key" ON "VoiceSession"("ticketHash");

-- CreateIndex
CREATE INDEX "VoiceSession_roundId_idx" ON "VoiceSession"("roundId");

-- CreateIndex
CREATE INDEX "VoiceSession_organizationId_endedAt_idx" ON "VoiceSession"("organizationId", "endedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceSession_organizationId_id_key" ON "VoiceSession"("organizationId", "id");

-- CreateIndex
CREATE INDEX "TranscriptSegment_voiceSessionId_idx" ON "TranscriptSegment"("voiceSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "TranscriptSegment_roundId_seq_key" ON "TranscriptSegment"("roundId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "Recording_voiceSessionId_key" ON "Recording"("voiceSessionId");

-- CreateIndex
CREATE INDEX "Recording_roundId_idx" ON "Recording"("roundId");

-- CreateIndex
CREATE UNIQUE INDEX "Recording_organizationId_voiceSessionId_key" ON "Recording"("organizationId", "voiceSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "Evaluation_roundId_key" ON "Evaluation"("roundId");

-- CreateIndex
CREATE INDEX "Evaluation_organizationId_createdAt_idx" ON "Evaluation"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Evaluation_organizationId_roundId_key" ON "Evaluation"("organizationId", "roundId");

-- CreateIndex
CREATE UNIQUE INDEX "Interview_organizationId_id_key" ON "Interview"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "Round" ADD CONSTRAINT "Round_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Round" ADD CONSTRAINT "Round_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceSession" ADD CONSTRAINT "VoiceSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceSession" ADD CONSTRAINT "VoiceSession_organizationId_roundId_fkey" FOREIGN KEY ("organizationId", "roundId") REFERENCES "Round"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_organizationId_roundId_fkey" FOREIGN KEY ("organizationId", "roundId") REFERENCES "Round"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_organizationId_voiceSessionId_fkey" FOREIGN KEY ("organizationId", "voiceSessionId") REFERENCES "VoiceSession"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_organizationId_roundId_fkey" FOREIGN KEY ("organizationId", "roundId") REFERENCES "Round"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_organizationId_voiceSessionId_fkey" FOREIGN KEY ("organizationId", "voiceSessionId") REFERENCES "VoiceSession"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evaluation" ADD CONSTRAINT "Evaluation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evaluation" ADD CONSTRAINT "Evaluation_organizationId_roundId_fkey" FOREIGN KEY ("organizationId", "roundId") REFERENCES "Round"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariantes que la base garantiza aunque la app tuviera un bug.
ALTER TABLE "Round" ADD CONSTRAINT "Round_durationMs_check" CHECK ("durationMs" >= 0);
ALTER TABLE "Round" ADD CONSTRAINT "Round_score_check" CHECK ("score" IS NULL OR ("score" >= 0 AND "score" <= 100));
ALTER TABLE "VoiceSession" ADD CONSTRAINT "VoiceSession_durationMs_check" CHECK ("durationMs" >= 0 AND "timelineOffsetMs" >= 0);
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_speaker_check" CHECK ("speaker" IN ('candidate', 'interviewer'));
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_times_check" CHECK ("startMs" >= 0 AND "endMs" >= "startMs");
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_size_check" CHECK ("bytes" > 0 AND "durationMs" >= 0);
