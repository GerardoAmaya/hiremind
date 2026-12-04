'use client';

import { useLocale } from 'next-intl';
import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  const id = window.setInterval(onChange, 1000);
  return () => window.clearInterval(id);
}

/**
 * Hora en la zona del navegador, en 12 h y con su desfase: "1:24:02 p. m. · GMT-6" en es,
 * "1:24:02 PM · GMT-6" en en. Cada persona ve su hora local, no UTC.
 */
export function formatLocalClock(date: Date, locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZoneName: 'shortOffset',
  }).formatToParts(date);
  const zone = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
  const time = parts
    .filter((p) => p.type !== 'timeZoneName')
    .map((p) => p.value)
    .join('')
    .trim();
  return zone ? `${time} · ${zone}` : time;
}

// En servidor no hay hora "viva": placeholder estable para no romper la hidratación.
const serverSnapshot = () => '--:--:--';

/** Reloj de consola. aria-hidden en el valor: un lector no debe anunciarlo cada segundo. */
export function LocalClock({ label }: { label: string }) {
  const locale = useLocale();
  const time = useSyncExternalStore(
    subscribe,
    () => formatLocalClock(new Date(), locale),
    serverSnapshot,
  );
  return (
    <span className="font-mono text-xs tabular-nums text-text-2">
      <span className="sr-only">{label}</span>
      <span aria-hidden>{time}</span>
    </span>
  );
}
