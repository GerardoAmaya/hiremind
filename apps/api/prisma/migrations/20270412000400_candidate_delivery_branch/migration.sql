-- Solo agrega: rama de entrega de los repos nuevos de candidatos (NULL = comportamiento anterior).
ALTER TABLE "CandidateRepo" ADD COLUMN "deliveryBranch" TEXT;
