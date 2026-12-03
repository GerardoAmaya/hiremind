'use client';

import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  const id = window.setInterval(onChange, 1000);
  return () => window.clearInterval(id);
}

const snapshot = () => new Date().toISOString().slice(11, 19);
// En servidor no hay hora "viva": placeholder estable para no romper la hidratación.
const serverSnapshot = () => '--:--:--';

/** Reloj UTC de consola. aria-hidden en el valor: un lector no debe anunciarlo cada segundo. */
export function UtcClock({ label }: { label: string }) {
  const time = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return (
    <span className="font-mono text-xs tabular-nums text-text-2">
      <span className="sr-only">{label}</span>
      <span aria-hidden>UTC {time}</span>
    </span>
  );
}
