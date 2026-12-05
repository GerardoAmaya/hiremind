-- Enlace compartido del informe: mostrar la decisión de contratación es opcional por enlace. Solo
-- agrega una columna con valor por defecto false (compatible hacia atrás): los enlaces ya creados
-- siguen sin revelar el resultado del candidato.

-- AlterTable
ALTER TABLE "ReportShare" ADD COLUMN "includeDecision" BOOLEAN NOT NULL DEFAULT false;
