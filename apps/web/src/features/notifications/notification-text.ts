import type { Notification, NotificationType } from '@hiremind/shared';

/** Destino de la notificación; la API solo manda entidad + id y la web arma la ruta. */
export function notificationHref(n: Pick<Notification, 'entityType' | 'entityId'>): string {
  return n.entityType === 'INTERVIEW'
    ? `/app/interviews/${encodeURIComponent(n.entityId)}`
    : '/app/applications';
}

/** Tono del aviso emergente según el tipo. */
export function notificationTone(type: NotificationType): 'info' | 'pass' | 'warn' {
  if (type === 'EVALUATION_FAILED') return 'warn';
  if (type === 'REPORT_READY') return 'pass';
  return 'info';
}
