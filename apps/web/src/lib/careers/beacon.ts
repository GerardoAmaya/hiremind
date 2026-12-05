// Sin zod en el navegador: una guarda mínima basta (la API valida el cuerpo con su lista blanca).
import { CAREERS_EVENT_TYPE_VALUES, type CareersEvent } from '@hiremind/shared';

/**
 * Métricas de la página de empleos desde el navegador: un beacon de primera parte, sin cookies,
 * sin identificadores y sin scripts de terceros. Solo dice "alguien vio esta página" o "alguien
 * empezó a aplicar"; el servidor guarda contadores diarios.
 *
 * - Con Do Not Track o Global Privacy Control activos no se manda nada.
 * - Un prerender (o una pestaña abierta en segundo plano) no cuenta hasta que se ve de verdad.
 * - Cada evento cuenta una vez por pestaña (sessionStorage guarda solo una marca local que nunca
 *   sale del navegador): recargar no infla las visitas.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mismo contrato que careersEventSchema, sin zod: tipo conocido, UUID y vacante en apply_start. */
export function toCareersEvent(event: CareersEvent): CareersEvent | null {
  if (!(CAREERS_EVENT_TYPE_VALUES as readonly string[]).includes(event.type)) return null;
  if (event.jobId !== undefined && !UUID.test(event.jobId)) return null;
  if (event.type === 'apply_start' && event.jobId === undefined) return null;
  return event.jobId === undefined
    ? { type: event.type }
    : { type: event.type, jobId: event.jobId };
}

interface PrivacyNavigator {
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}

/** ¿La persona pidió no ser medida? (DNT o GPC). */
export function privacyOptOut(nav: PrivacyNavigator | undefined, win?: { doNotTrack?: unknown }) {
  if (nav === undefined) return true;
  return nav.doNotTrack === '1' || win?.doNotTrack === '1' || nav.globalPrivacyControl === true;
}

/** Marca local de "ya contado en esta pestaña". */
export function onceKey(slug: string, event: CareersEvent): string {
  return `hm:cm:${slug}:${event.jobId ?? 'org'}:${event.type}`;
}

function alreadySent(key: string): boolean {
  try {
    if (window.sessionStorage.getItem(key) !== null) return true;
    window.sessionStorage.setItem(key, '1');
    return false;
  } catch {
    // Almacenamiento bloqueado: se cuenta igual (sin marca no hay forma de deduplicar).
    return false;
  }
}

/** Envía el evento (sendBeacon; si no existe o falla, fetch con keepalive). Nunca lanza. */
export function sendCareersEvent(slug: string, event: CareersEvent): void {
  if (typeof window === 'undefined') return;
  const parsed = toCareersEvent(event);
  if (parsed === null) return;
  if (privacyOptOut(window.navigator as PrivacyNavigator, window as { doNotTrack?: unknown })) {
    return;
  }
  if (alreadySent(onceKey(slug, parsed))) return;
  const url = `/api/v1/careers/${encodeURIComponent(slug)}/events`;
  const body = JSON.stringify(parsed);
  try {
    const blob = new Blob([body], { type: 'application/json' });
    if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(url, blob)) return;
  } catch {
    // Se intenta con fetch.
  }
  void fetch(url, {
    method: 'POST',
    body,
    keepalive: true,
    credentials: 'omit',
    headers: { 'content-type': 'application/json' },
  }).catch(() => undefined);
}

/**
 * Ejecuta `send` cuando la página de verdad se ve: espera a que termine un prerender y a que la
 * pestaña sea visible. Devuelve la limpieza para un efecto de React.
 */
export function whenVisible(send: () => void): () => void {
  const doc = document as Document & { prerendering?: boolean };
  let done = false;
  const tryNow = () => {
    if (done || doc.prerendering === true || doc.visibilityState !== 'visible') return;
    done = true;
    send();
    cleanup();
  };
  const cleanup = () => {
    doc.removeEventListener('visibilitychange', tryNow);
    doc.removeEventListener('prerenderingchange', tryNow);
  };
  doc.addEventListener('visibilitychange', tryNow);
  doc.addEventListener('prerenderingchange', tryNow);
  tryNow();
  return cleanup;
}
