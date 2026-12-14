-- Candidato creado sin CV: no hay perfil que extraer, así que no queda "procesando" para siempre.
-- Solo agrega un valor al enum (compatible hacia atrás).
ALTER TYPE "ProfileStatus" ADD VALUE IF NOT EXISTS 'NONE';
