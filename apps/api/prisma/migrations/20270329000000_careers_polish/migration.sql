-- Careers polish (1/2): datos de publicación de la vacante y marca de la empresa. Solo agrega
-- (compatible hacia atrás): enums nuevos, columnas opcionales o con valor por defecto en "Job" y
-- una tabla nueva. Los topes repiten los del contrato (job-posting.ts y careers.ts).

-- CreateEnum
CREATE TYPE "WorkplaceType" AS ENUM ('REMOTE', 'HYBRID', 'ONSITE');

-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP');

-- CreateEnum
CREATE TYPE "SalaryPeriod" AS ENUM ('MONTH', 'YEAR');

-- CreateEnum
CREATE TYPE "CompanySize" AS ENUM ('SIZE_1_10', 'SIZE_11_50', 'SIZE_51_200', 'SIZE_201_1000', 'SIZE_1001_5000', 'SIZE_5000_PLUS');

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "benefits" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "employmentType" "EmploymentType",
ADD COLUMN     "locationCity" TEXT,
ADD COLUMN     "locationCountry" TEXT,
ADD COLUMN     "requirements" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "responsibilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "salaryCurrency" TEXT,
ADD COLUMN     "salaryMax" INTEGER,
ADD COLUMN     "salaryMin" INTEGER,
ADD COLUMN     "salaryPeriod" "SalaryPeriod",
ADD COLUMN     "showSalary" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "workplaceType" "WorkplaceType";

-- Defensa en profundidad: país ISO alfa-2, ciudad solo con país, salario completo o ausente y
-- coherente, moneda ISO de 3 letras, "mostrar salario" solo con salario y listas con tope.
ALTER TABLE "Job" ADD CONSTRAINT "Job_posting_check"
  CHECK (("locationCountry" IS NULL OR "locationCountry" ~ '^[A-Z]{2}$')
    AND ("locationCity" IS NULL OR ("locationCountry" IS NOT NULL AND char_length("locationCity") BETWEEN 2 AND 80))
    AND (("salaryMin" IS NULL AND "salaryMax" IS NULL AND "salaryCurrency" IS NULL AND "salaryPeriod" IS NULL)
      OR ("salaryMin" IS NOT NULL AND "salaryMax" IS NOT NULL AND "salaryCurrency" IS NOT NULL AND "salaryPeriod" IS NOT NULL
        AND "salaryMin" >= 0 AND "salaryMax" > 0 AND "salaryMin" <= "salaryMax"
        AND "salaryCurrency" ~ '^[A-Z]{3}$'))
    AND (NOT "showSalary" OR "salaryMin" IS NOT NULL)
    AND COALESCE(cardinality("responsibilities"), 0) <= 12
    AND COALESCE(cardinality("requirements"), 0) <= 12
    AND COALESCE(cardinality("benefits"), 0) <= 12);

-- CreateTable
CREATE TABLE "CareersProfile" (
    "organizationId" UUID NOT NULL,
    "about" TEXT,
    "website" TEXT,
    "size" "CompanySize",
    "industry" TEXT,
    "logoKey" TEXT,
    "logoContentType" TEXT,
    "logoSizeBytes" INTEGER,
    "logoWidth" INTEGER,
    "logoHeight" INTEGER,
    "logoVersion" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CareersProfile_pkey" PRIMARY KEY ("organizationId")
);

-- Topes iguales a los del contrato; el logo solo raster (nunca SVG) y completo o ausente.
ALTER TABLE "CareersProfile" ADD CONSTRAINT "CareersProfile_bounds_check"
  CHECK (("about" IS NULL OR char_length("about") <= 600)
    AND ("website" IS NULL OR (char_length("website") <= 200 AND "website" LIKE 'https://%'))
    AND ("industry" IS NULL OR char_length("industry") <= 60)
    AND (("logoKey" IS NULL AND "logoContentType" IS NULL AND "logoSizeBytes" IS NULL
          AND "logoWidth" IS NULL AND "logoHeight" IS NULL AND "logoVersion" IS NULL)
      OR ("logoKey" IS NOT NULL AND "logoVersion" ~ '^[a-z0-9]{8,32}$'
          AND "logoContentType" IN ('image/png', 'image/jpeg', 'image/webp')
          AND "logoSizeBytes" BETWEEN 1 AND 1048576
          AND "logoWidth" BETWEEN 32 AND 2048 AND "logoHeight" BETWEEN 32 AND 2048)));

-- AddForeignKey
ALTER TABLE "CareersProfile" ADD CONSTRAINT "CareersProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
