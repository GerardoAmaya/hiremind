import { Injectable } from '@nestjs/common';
import {
  notificationParamsSchema,
  type Notification,
  type NotificationList,
  type NotificationListQuery,
} from '@hiremind/shared';
import { keysetAfter, keysetOrder, keysetTake, toPage } from '../common/pagination.js';
import { notFound } from '../common/api-error.js';
import { DbService } from '../db/db.service.js';

interface Row {
  id: string;
  type: Notification['type'];
  params: unknown;
  entityType: Notification['entityType'];
  entityId: string;
  readAt: Date | null;
  createdAt: Date;
}

function toNotification(row: Row): Notification {
  // params viene de una columna que solo escribe la API, pero se revalida: nunca sale algo ajeno.
  const params = notificationParamsSchema.safeParse(row.params);
  return {
    id: row.id,
    type: row.type,
    params: params.success ? params.data : {},
    entityType: row.entityType,
    entityId: row.entityId,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Lectura de las notificaciones propias. Toda consulta pasa por db.tenant (empresa y usuario del
 * JWT verificado) y filtra por userId además de la política RLS: nunca se acepta un usuario o
 * empresa del cliente, y la de otro usuario responde 404 sin revelar que existe.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly db: DbService) {}

  async list(userId: string, query: NotificationListQuery): Promise<NotificationList> {
    const { rows, unreadCount } = await this.db.tenant(async (tx) => {
      const found = await tx.notification.findMany({
        where: { AND: [{ userId }, keysetAfter(query.cursor, 'createdAt')] },
        orderBy: keysetOrder('createdAt'),
        take: keysetTake(query),
      });
      const unread = await tx.notification.count({ where: { userId, readAt: null } });
      return { rows: found, unreadCount: unread };
    });
    const page = toPage(rows, query, (r) => r.createdAt, toNotification);
    return { ...page, unreadCount };
  }

  async markRead(userId: string, id: string): Promise<{ unreadCount: number }> {
    return this.db.tenant(async (tx) => {
      const exists = await tx.notification.findFirst({
        where: { id, userId },
        select: { id: true },
      });
      if (exists === null) throw notFound('Notification not found');
      await tx.notification.updateMany({
        where: { id, userId, readAt: null },
        data: { readAt: new Date() },
      });
      return { unreadCount: await tx.notification.count({ where: { userId, readAt: null } }) };
    });
  }

  async markAllRead(userId: string): Promise<{ unreadCount: number }> {
    return this.db.tenant(async (tx) => {
      await tx.notification.updateMany({
        where: { userId, readAt: null },
        data: { readAt: new Date() },
      });
      return { unreadCount: 0 };
    });
  }
}
