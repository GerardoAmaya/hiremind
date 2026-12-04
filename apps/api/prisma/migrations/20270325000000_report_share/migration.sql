-- Compartir el informe: enlace de solo lectura que vence. Solo agrega (compatible hacia atrás):
-- una tabla nueva, sin tocar columnas existentes.

-- CreateTable
CREATE TABLE "ReportShare" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" UUID,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "lastViewedAt" TIMESTAMPTZ(3),
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReportShare_tokenHash_key" ON "ReportShare"("tokenHash");

-- CreateIndex
CREATE INDEX "ReportShare_organizationId_interviewId_idx" ON "ReportShare"("organizationId", "interviewId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportShare_organizationId_id_key" ON "ReportShare"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "ReportShare" ADD CONSTRAINT "ReportShare_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportShare" ADD CONSTRAINT "ReportShare_organizationId_interviewId_fkey" FOREIGN KEY ("organizationId", "interviewId") REFERENCES "Interview"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariantes que la base garantiza aunque la app tuviera un bug: el hash es un SHA-256 en hex
-- (nunca el token), la vigencia es de 1 a 30 días y el contador no baja de cero.
ALTER TABLE "ReportShare" ADD CONSTRAINT "ReportShare_token_hash_check" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "ReportShare" ADD CONSTRAINT "ReportShare_expiry_check" CHECK (
  "expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + interval '30 days 1 minute'
);
ALTER TABLE "ReportShare" ADD CONSTRAINT "ReportShare_views_check" CHECK ("viewCount" >= 0);
