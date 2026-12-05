-- Careers polish (3/3). Solo agrega (compatible hacia atrás).
-- 1) "publishedAt": cuándo la vacante pasó a ser pública. Es la fecha de publicación original
--    (datePosted de Google for Jobs y "Publicada" en la ficha); "updatedAt" cambia con cada edición
--    y solo sirve para el <lastmod> del sitemap. Las vacantes ya publicadas toman su "updatedAt".
ALTER TABLE "Job" ADD COLUMN "publishedAt" TIMESTAMPTZ(3);

UPDATE "Job" SET "publishedAt" = "updatedAt" WHERE "published";

-- 2) Sitemap: el <lastmod> de la página de una empresa también cambia cuando cambia su marca.
--    Misma bandera de transacción que las demás políticas del sitemap y solo empresas con página
--    pública; la consulta lee únicamente "updatedAt" (ver DbService.careersSitemap).
CREATE POLICY careers_profile_careers_sitemap ON "CareersProfile" FOR SELECT TO hiremind_app
  USING (app.careers_sitemap_scan() AND EXISTS (
    SELECT 1 FROM "Organization" o
    WHERE o."id" = "CareersProfile"."organizationId" AND o."suspendedAt" IS NULL AND NOT o."isDemo"));
