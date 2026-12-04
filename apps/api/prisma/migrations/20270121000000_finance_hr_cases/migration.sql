-- F4.5b · Contabilidad y auditoría (CASE) y recursos humanos (DELIVERABLE). Solo agrega (compatible
-- hacia atrás): valores de enum nuevos y columnas nulas en tablas existentes. Ningún valor nuevo se
-- usa en esta misma migración (ALTER TYPE ... ADD VALUE no puede usarse en la transacción que lo crea).
-- Las tablas ya tienen RLS (challenge_engine_rls, role_categories_rls): no hay políticas nuevas.

-- AlterEnum
ALTER TYPE "ChallengeKind" ADD VALUE 'ACCOUNTING';
ALTER TYPE "ChallengeKind" ADD VALUE 'AUDIT';
ALTER TYPE "ChallengeKind" ADD VALUE 'HR';

-- AlterTable: caso de la plantilla, semilla del dataset, Excel en R2 y clave cifrada.
ALTER TABLE "Challenge" ADD COLUMN "roleCase" JSONB,
ADD COLUMN "caseSeed" INTEGER,
ADD COLUMN "workbookKey" TEXT,
ADD COLUMN "caseKeyCipher" TEXT;

-- AlterTable: evidencia del candidato (Excel de trabajo) y sus señales.
ALTER TABLE "Deliverable" ADD COLUMN "evidenceKey" TEXT,
ADD COLUMN "evidenceSignals" JSONB,
ADD COLUMN "evidenceSizeBytes" INTEGER,
ADD COLUMN "evidenceUploadedAt" TIMESTAMPTZ(3);

-- Invariantes que la base garantiza aunque la app tuviera un bug.
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_case_seed_check" CHECK ("caseSeed" IS NULL OR "caseSeed" >= 0);
-- La clave cifrada es pequeña (decenas de KB como mucho).
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_case_key_size_check" CHECK ("caseKeyCipher" IS NULL OR octet_length("caseKeyCipher") <= 262144);
ALTER TABLE "Challenge" ADD CONSTRAINT "Challenge_role_case_size_check" CHECK ("roleCase" IS NULL OR octet_length("roleCase"::text) <= 262144);
-- Evidencia: todo o nada, y nunca más de CASE_EVIDENCE_MAX_BYTES (5 MiB).
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_evidence_check" CHECK (
  ("evidenceKey" IS NULL AND "evidenceSignals" IS NULL AND "evidenceSizeBytes" IS NULL AND "evidenceUploadedAt" IS NULL)
  OR ("evidenceKey" IS NOT NULL AND "evidenceSignals" IS NOT NULL AND "evidenceSizeBytes" BETWEEN 1 AND 5242880 AND "evidenceUploadedAt" IS NOT NULL)
);
