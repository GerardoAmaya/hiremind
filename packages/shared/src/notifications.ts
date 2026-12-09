import { z } from 'zod';
import { pageQueryFields, pageSchema } from './pagination.js';

/**
 * Notificaciones del reclutador (campana de la barra superior). El servidor guarda datos
 * estructurados (tipo + parámetros + entidad destino), nunca HTML ni URLs: el texto y el enlace
 * los arma el cliente en su idioma. Los parámetros solo llevan lo que el reclutador ya ve en la
 * consola: nombre del candidato y título de la vacante.
 */
export const NOTIFICATION_TYPE_VALUES = [
  'APPLICATION_RECEIVED',
  'BEHAVIORAL_COMPLETED',
  'CHALLENGE_SUBMITTED',
  'GRADE_READY',
  'REPORT_READY',
  'EVALUATION_FAILED',
  // Al final: un valor nuevo de enum en PostgreSQL se agrega al final.
  'TECHNICAL_COMPLETED',
] as const;
export const notificationTypeSchema = z.enum(NOTIFICATION_TYPE_VALUES);
export type NotificationType = z.infer<typeof notificationTypeSchema>;

/** A qué pantalla lleva la notificación; la URL la construye la web. */
export const NOTIFICATION_ENTITY_VALUES = ['INTERVIEW', 'APPLICATION'] as const;
export const notificationEntitySchema = z.enum(NOTIFICATION_ENTITY_VALUES);
export type NotificationEntity = z.infer<typeof notificationEntitySchema>;

/** Etapa que falló en EVALUATION_FAILED. */
export const NOTIFICATION_STAGE_VALUES = [
  'behavioral',
  'technical',
  'grading',
  'defense',
  'report',
] as const;
export const notificationStageSchema = z.enum(NOTIFICATION_STAGE_VALUES);
export type NotificationStage = z.infer<typeof notificationStageSchema>;

export const notificationParamsSchema = z.strictObject({
  candidateName: z.string().max(200).optional(),
  jobTitle: z.string().max(200).optional(),
  stage: notificationStageSchema.optional(),
});
export type NotificationParams = z.infer<typeof notificationParamsSchema>;

export const notificationSchema = z.object({
  id: z.uuid(),
  type: notificationTypeSchema,
  params: notificationParamsSchema.default({}),
  entityType: notificationEntitySchema,
  entityId: z.uuid(),
  readAt: z.iso.datetime().nullable().default(null),
  createdAt: z.iso.datetime(),
});
export type Notification = z.infer<typeof notificationSchema>;

/**
 * Lista paginada (cursor) más el total sin leer. `unreadCount` es opcional en la lectura: una API
 * anterior sin el campo se toma como 0 durante un despliegue.
 */
export const notificationListSchema = pageSchema(notificationSchema).extend({
  unreadCount: z.number().int().min(0).default(0),
});
export type NotificationList = z.infer<typeof notificationListSchema>;

/** Query de la lista: solo la paginación (esquema estricto, un parámetro de más es 400). */
export const notificationListQuerySchema = z.strictObject(pageQueryFields);
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
