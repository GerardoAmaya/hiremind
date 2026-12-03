import type { Prisma } from '../generated/prisma/client.js';
import type { Tx } from '../db/db.service.js';

export interface AuditEntry {
  organizationId: string;
  actorId: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
}

/**
 * Registra quién hizo qué, dentro de la misma transacción que el cambio (o se guardan ambos o ninguno).
 * Nunca se guardan secretos (contraseñas, tokens ni sus hashes).
 */
export async function audit(tx: Tx, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId: entry.organizationId,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      ...(entry.before === undefined ? {} : { before: entry.before }),
      ...(entry.after === undefined ? {} : { after: entry.after }),
    },
  });
}
