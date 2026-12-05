import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { CareersMetricsView } from '@/features/careers/careers-metrics';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('careersMetrics');
  return { title: t('metaTitle') };
}

// Aplicaciones → Métricas de la página de empleos.
export default function Page() {
  return (
    // useSearchParams (?days) en el cliente necesita su límite de Suspense.
    <Suspense>
      <CareersMetricsView />
    </Suspense>
  );
}
