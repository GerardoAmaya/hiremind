'use client';

import { useEffect } from 'react';
import { sendCareersEvent, whenVisible } from '@/lib/careers/beacon';

/**
 * Cuenta una visita a la página de la empresa (sin jobId) o de una vacante. No pinta nada; ver
 * lib/careers/beacon.ts para las reglas de privacidad.
 */
export function CareersBeacon({ slug, jobId }: { slug: string; jobId?: string | undefined }) {
  useEffect(
    () =>
      whenVisible(() => {
        sendCareersEvent(slug, jobId === undefined ? { type: 'view' } : { type: 'view', jobId });
      }),
    [slug, jobId],
  );
  return null;
}
