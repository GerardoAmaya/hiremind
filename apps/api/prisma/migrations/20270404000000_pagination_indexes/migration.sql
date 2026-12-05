-- Paginación por cursor (keyset): orden estable por fecha descendente y, a igualdad, id
-- descendente. Solo agrega índices (compatible hacia atrás); los índices viejos de
-- (organizationId, createdAt) quedan hasta un PR posterior que los retire.

-- CreateIndex
CREATE INDEX "AuditLog_organizationId_createdAt_id_idx" ON "AuditLog"("organizationId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Job_organizationId_createdAt_id_idx" ON "Job"("organizationId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Candidate_organizationId_createdAt_id_idx" ON "Candidate"("organizationId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Interview_organizationId_createdAt_id_idx" ON "Interview"("organizationId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Application_organizationId_confirmedAt_id_idx" ON "Application"("organizationId", "confirmedAt", "id");

-- CreateIndex
CREATE INDEX "Application_candidateAccountId_createdAt_id_idx" ON "Application"("candidateAccountId", "createdAt", "id");
