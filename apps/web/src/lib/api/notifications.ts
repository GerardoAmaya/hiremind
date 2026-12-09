import { notificationListSchema, type NotificationList } from '@hiremind/shared';
import { z } from 'zod';
import { apiClient } from './client';

const seg = encodeURIComponent;

// unreadCount opcional: una API anterior sin el campo se toma como 0 durante el despliegue.
const unreadSchema = z.object({ unreadCount: z.number().int().min(0).default(0) });

export const notificationsApi = {
  /** Sin cursor: las más recientes. Con cursor: la página siguiente (más antiguas). */
  list(orgId: string, signal?: AbortSignal, cursor?: string): Promise<NotificationList> {
    const next = cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`;
    return apiClient.json(`/orgs/${seg(orgId)}/notifications?limit=20${next}`, {
      schema: notificationListSchema,
      signal,
    });
  },
  read(orgId: string, id: string): Promise<{ unreadCount: number }> {
    return apiClient.json(`/orgs/${seg(orgId)}/notifications/${seg(id)}/read`, {
      method: 'POST',
      schema: unreadSchema,
    });
  },
  readAll(orgId: string): Promise<{ unreadCount: number }> {
    return apiClient.json(`/orgs/${seg(orgId)}/notifications/read-all`, {
      method: 'POST',
      schema: unreadSchema,
    });
  },
};
