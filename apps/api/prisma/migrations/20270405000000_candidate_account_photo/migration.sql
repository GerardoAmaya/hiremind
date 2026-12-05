-- Foto de perfil de la cuenta de candidato. Solo agrega columnas NULL (compatible hacia atrás: la
-- versión anterior de la API no las lee ni las escribe durante el despliegue). La foto es solo de
-- la persona: ninguna tabla de empresa la referencia. RLS sin cambios: las columnas viven en
-- "CandidateAccount", cuya política candidate_account_self ya limita cada fila a su cuenta.

-- AlterTable
ALTER TABLE "CandidateAccount" ADD COLUMN "photoKey" TEXT,
ADD COLUMN "photoUpdatedAt" TIMESTAMPTZ(3),
ADD COLUMN "googlePictureUrl" TEXT;

-- Defensa en profundidad (iguales al código): la llave de la foto es propia de la cuenta y la URL
-- de Google solo puede ser https del host en lista blanca. NULL pasa siempre.
ALTER TABLE "CandidateAccount" ADD CONSTRAINT "CandidateAccount_photo_check"
  CHECK (
    ("photoKey" IS NULL OR (char_length("photoKey") BETWEEN 1 AND 512
      AND "photoKey" LIKE 'candidate-accounts/' || "id"::text || '/photo-%'))
    AND ("googlePictureUrl" IS NULL OR (char_length("googlePictureUrl") BETWEEN 1 AND 2048
      AND "googlePictureUrl" LIKE 'https://lh3.googleusercontent.com/%'))
  );
