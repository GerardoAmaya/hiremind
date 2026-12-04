'use client';

import { useFormatter } from 'next-intl';
import { useEffect, useState } from 'react';

/** Hora local del candidato (el reto se vive en su zona, no en la UTC de la consola). */
export function useLocalTime() {
  const format = useFormatter();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    time: (iso: string) => format.dateTime(new Date(iso), { timeStyle: 'short', timeZone }),
    timeWithSeconds: (iso: string) =>
      format.dateTime(new Date(iso), {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZone,
      }),
    dateTime: (iso: string) =>
      format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short', timeZone }),
  };
}

/** Reloj de pared que avanza cada segundo mientras `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [active]);
  return now;
}
