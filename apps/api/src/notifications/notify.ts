import type { NotificationEntity, NotificationParams, NotificationType } from '@hiremind/shared';
import type { Tx } from '../db/db.service.js';

export interface NotifyInput {
  organizationId: string;
  /** Quien causó el evento: no se notifica a sí mismo. Null en los eventos del candidato o del sistema. */
  actorId?: string | null;
  type: NotificationType;
  entityType: NotificationEntity;
  entityId: string;
  /** Solo nombre del candidato, título de la vacante y etapa: lo que el reclutador ya ve. */
  params?: NotificationParams;
}

const MAX_TEXT = 200;

function clip(text: string | undefined): string | undefined {
  return text === undefined ? undefined : text.slice(0, MAX_TEXT);
}

/**
 * Crea la notificación para los miembros de la empresa (OWNER y RECRUITER) menos el actor, dentro
 * de la misma transacción del evento. Un fallo aquí NUNCA rompe el flujo principal: va envuelto en
 * un SAVEPOINT, así que un error de la base se deshace sin abortar la transacción de quien llama.
 * No escribe nada en logs (ni datos ni errores).
 */
export async function notify(
  tx: Tx,
  input: NotifyInput,
  loadParams?: () => Promise<NotificationParams>,
): Promise<void> {
  try {
    await tx.$executeRaw`SAVEPOINT hm_notify`;
  } catch {
    return;
  }
  try {
    const loaded = loadParams === undefined ? {} : await loadParams();
    const merged: NotificationParams = { ...loaded, ...input.params };
    const members = await tx.membership.findMany({
      where: { organizationId: input.organizationId },
      select: { userId: true },
    });
    const recipients = members.filter((m) => m.userId !== input.actorId);
    if (recipients.length > 0) {
      const params: NotificationParams = {
        ...(merged.candidateName === undefined
          ? {}
          : { candidateName: clip(merged.candidateName) }),
        ...(merged.jobTitle === undefined ? {} : { jobTitle: clip(merged.jobTitle) }),
        ...(merged.stage === undefined ? {} : { stage: merged.stage }),
      };
      await tx.notification.createMany({
        data: recipients.map((m) => ({
          organizationId: input.organizationId,
          userId: m.userId,
          type: input.type,
          entityType: input.entityType,
          entityId: input.entityId,
          params,
        })),
      });
    }
    await tx.$executeRaw`RELEASE SAVEPOINT hm_notify`;
  } catch {
    // Se deshace solo lo de la notificación; el evento principal sigue.
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT hm_notify`.catch(() => undefined);
  }
}

/**
 * Notificación sobre una entrevista: carga el nombre del candidato y el título de la vacante (los
 * que el reclutador ya ve) y apunta a la entrevista. Tampoco rompe el flujo si algo falla.
 */
export async function notifyInterview(
  tx: Tx,
  input: {
    organizationId: string;
    interviewId: string;
    type: NotificationType;
    stage?: NotificationParams['stage'];
  },
): Promise<void> {
  await notify(
    tx,
    {
      organizationId: input.organizationId,
      type: input.type,
      entityType: 'INTERVIEW',
      entityId: input.interviewId,
      ...(input.stage === undefined ? {} : { params: { stage: input.stage } }),
    },
    async () => {
      const interview = await tx.interview.findUnique({
        where: { id: input.interviewId },
        select: { candidate: { select: { name: true } }, job: { select: { title: true } } },
      });
      return interview === null
        ? {}
        : { candidateName: interview.candidate.name, jobTitle: interview.job.title };
    },
  );
}
