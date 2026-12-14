-- Enlaces de perfil (GitHub, LinkedIn) leídos de los hipervínculos del CV. Aditiva: las filas
-- existentes quedan con lista vacía. La cubre la RLS de "Candidate" de siempre.
ALTER TABLE "Candidate" ADD COLUMN "links" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
