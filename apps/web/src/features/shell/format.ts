'use client';

import { useFormatter } from 'next-intl';

/** Fechas de la consola: cortas, en UTC (zona fija del proyecto) y con la marca visible. */
export function useDateFormat() {
  const format = useFormatter();
  return {
    date: (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium' }),
    dateTime: (iso: string) =>
      `${format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' })} UTC`,
    relative: (iso: string) => format.relativeTime(new Date(iso)),
  };
}
