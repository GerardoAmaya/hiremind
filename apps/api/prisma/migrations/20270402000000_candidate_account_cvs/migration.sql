-- Dos CV por cuenta de candidato (1/2): español e inglés. Solo agrega (compatible hacia atrás):
-- una tabla nueva y el relleno desde las columnas de antes. "CandidateAccount"."cvKey",
-- "cvSizeBytes" y "cvUploadedAt" quedan (obsoletas, sin lectura en el código nuevo): la versión
-- anterior de la API las sigue leyendo durante el despliegue y se quitarán en una migración aparte.

-- CreateTable
CREATE TABLE "CandidateAccountCv" (
    "id" UUID NOT NULL,
    "candidateAccountId" UUID NOT NULL,
    "language" "Locale" NOT NULL,
    "key" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CandidateAccountCv_pkey" PRIMARY KEY ("id")
);

-- Topes iguales a los del contrato (defensa en profundidad): PDF de hasta 5 MB y llave propia de
-- la cuenta (candidate-accounts/<accountId>/...), nunca de una empresa.
ALTER TABLE "CandidateAccountCv" ADD CONSTRAINT "CandidateAccountCv_bounds_check"
  CHECK ("sizeBytes" BETWEEN 1 AND 5242880
    AND char_length("key") BETWEEN 1 AND 512
    AND "key" LIKE 'candidate-accounts/' || "candidateAccountId"::text || '/%');

-- CreateIndex
CREATE UNIQUE INDEX "CandidateAccountCv_candidateAccountId_language_key" ON "CandidateAccountCv"("candidateAccountId", "language");

-- AddForeignKey
ALTER TABLE "CandidateAccountCv" ADD CONSTRAINT "CandidateAccountCv_candidateAccountId_fkey" FOREIGN KEY ("candidateAccountId") REFERENCES "CandidateAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Relleno: el CV único de cada cuenta pasa a ser su CV del idioma de la cuenta (misma llave de R2,
-- sin copiar el objeto). "CandidateAccount" tiene FORCE RLS (también para el dueño): se apaga solo
-- dentro de esta migración (una transacción) para que el SELECT vea todas las filas. Las llaves que
-- no son de la cuenta (no debería haber) se saltan para no romper el CHECK.
ALTER TABLE "CandidateAccount" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "CandidateAccountCv" ("id", "candidateAccountId", "language", "key", "sizeBytes", "uploadedAt")
SELECT gen_random_uuid(), a."id", a."locale", a."cvKey", a."cvSizeBytes", COALESCE(a."cvUploadedAt", a."updatedAt")
FROM "CandidateAccount" a
WHERE a."cvKey" IS NOT NULL
  AND a."cvSizeBytes" IS NOT NULL
  AND a."cvKey" LIKE 'candidate-accounts/' || a."id"::text || '/%'
ON CONFLICT ("candidateAccountId", "language") DO NOTHING;
ALTER TABLE "CandidateAccount" FORCE ROW LEVEL SECURITY;
