/**
 * Persistencia de los recorridos guiados: solo marca "visto" por usuario, recorrido y versión en
 * localStorage. Nada sensible: el id de usuario es un UUID opaco y el valor es done/skipped.
 * Subir la versión de un recorrido lo vuelve a mostrar (la clave cambia).
 */
const PREFIX = 'hm.tour.v1';

export type TourOutcome = 'done' | 'skipped';

export function tourKey(userId: string, tourId: string, version: number): string {
  return `${PREFIX}:${userId}:${tourId}:${version}`;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // Modo privado estricto o almacenamiento bloqueado: los recorridos simplemente no se recuerdan.
    return null;
  }
}

export function hasSeenTour(userId: string, tourId: string, version: number): boolean {
  const value = storage()?.getItem(tourKey(userId, tourId, version));
  return value === 'done' || value === 'skipped';
}

export function markTour(
  userId: string,
  tourId: string,
  version: number,
  outcome: TourOutcome,
): void {
  try {
    storage()?.setItem(tourKey(userId, tourId, version), outcome);
  } catch {
    // Cuota llena: no es crítico.
  }
}

/** Borra todas las marcas del usuario (todas las versiones): los recorridos vuelven a salir. */
export function resetTours(userId: string): number {
  const store = storage();
  if (!store) return 0;
  const prefix = `${PREFIX}:${userId}:`;
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) store.removeItem(key);
  return keys.length;
}
