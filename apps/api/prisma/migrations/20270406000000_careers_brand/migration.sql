-- Marca de la página de empleos, fase B: color, lema, compromiso de respuesta, año de fundación,
-- sede, valores, beneficios de toda la empresa y redes. Solo agrega columnas NULL o con default
-- (compatible hacia atrás: la versión anterior de la API no las lee ni las escribe durante el
-- despliegue). Viven en "CareersProfile", junto al resto de la marca pública (logo, sobre nosotros,
-- sitio): RLS sin cambios, la política careers_profile_isolation ya limita cada fila a su empresa.

-- AlterTable
ALTER TABLE "CareersProfile" ADD COLUMN "brandColor" VARCHAR(7),
ADD COLUMN "careersTagline" VARCHAR(120),
ADD COLUMN "responseSlaDays" SMALLINT,
ADD COLUMN "foundedYear" SMALLINT,
ADD COLUMN "hqCity" VARCHAR(80),
ADD COLUMN "hqCountry" CHAR(2),
ADD COLUMN "careersValues" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "careersPerks" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "socialLinks" JSONB NOT NULL DEFAULT '{}';

-- Defensa en profundidad (iguales al contrato careersBrandInputSchema): el color solo #rrggbb en
-- minúsculas (nunca llega CSS a la página), topes de días y año, sede completa o ausente, valores
-- como arreglo de hasta 6, beneficios hasta 12 y redes como objeto de las cuatro redes, solo con
-- textos https (el largo y el dominio de cada red los valida la API). El año máximo
-- lo valida la API (un CHECK no puede usar la fecha actual de forma estable). NULL pasa siempre.
ALTER TABLE "CareersProfile" ADD CONSTRAINT "CareersProfile_brand_check"
  CHECK (("brandColor" IS NULL OR "brandColor" ~ '^#[0-9a-f]{6}$')
    AND ("careersTagline" IS NULL OR char_length("careersTagline") BETWEEN 1 AND 120)
    AND ("responseSlaDays" IS NULL OR "responseSlaDays" BETWEEN 1 AND 30)
    AND ("foundedYear" IS NULL OR "foundedYear" >= 1800)
    AND (("hqCity" IS NULL AND "hqCountry" IS NULL)
      OR ("hqCity" IS NOT NULL AND char_length("hqCity") BETWEEN 2 AND 80
          AND "hqCountry" ~ '^[A-Z]{2}$'))
    AND jsonb_typeof("careersValues") = 'array' AND jsonb_array_length("careersValues") <= 6
    AND ("careersPerks" IS NULL OR cardinality("careersPerks") <= 12)
    AND jsonb_typeof("socialLinks") = 'object'
    AND ("socialLinks" - ARRAY['linkedin', 'github', 'x', 'instagram']) = '{}'::jsonb
    AND NOT jsonb_path_exists("socialLinks",
      '$.* ? (@.type() != "string" || !(@ starts with "https://"))'));
