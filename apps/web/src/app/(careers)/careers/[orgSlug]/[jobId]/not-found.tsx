import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobNotFoundView } from '@/features/careers/job-not-found';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Vacante desconocida, cerrada o sin publicar: 404 con la salida a las demás vacantes. */
export default async function CareersJobNotFound() {
  const t = await getTranslations('careers.notFound');
  const tn = await getTranslations('notFound');
  return (
    <JobNotFoundView
      copy={{ code: tn('code'), title: t('jobTitle'), body: t('jobBody'), home: tn('home') }}
      backLabel={t('backToJobs')}
    />
  );
}
