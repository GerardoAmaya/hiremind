'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@hiremind/ui';

/**
 * El reto CASE (tablas editables, pegado desde Excel, subida de evidencia) va en su propio chunk y
 * se carga solo en el cliente: los candidatos de otros retos nunca lo descargan.
 */
export const CaseLoader = dynamic(
  () => import('./candidate-case').then((m) => m.CandidateCaseView),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64" />
      </div>
    ),
  },
);
