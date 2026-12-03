'use client';

import { useEffect, useState } from 'react';

export interface LevelReading {
  /** Nivel actual [0, 1]. */
  readonly level: number;
  /** Máximo visto desde que se activó (p. ej. para saber si ya se escuchó la voz). */
  readonly peak: number;
}

const SILENT: LevelReading = { level: 0, peak: 0 };

/** Lee un nivel de audio ~12 veces por segundo para pintar un medidor (sin re-render por cuadro). */
export function useLevel(getLevel: () => number, active: boolean): LevelReading {
  const [reading, setReading] = useState<LevelReading>(SILENT);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      const level = getLevel();
      setReading((prev) => ({ level, peak: Math.max(prev.peak, level) }));
    }, 80);
    return () => {
      window.clearInterval(id);
      setReading(SILENT);
    };
  }, [getLevel, active]);
  return active ? reading : SILENT;
}
