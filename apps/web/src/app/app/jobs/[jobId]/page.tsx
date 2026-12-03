import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobDetail } from '@/features/jobs/job-detail';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('jobDetail');
  return { title: t('metaTitle') };
}

export default async function Page({ params }: PageProps<'/app/jobs/[jobId]'>) {
  const { jobId } = await params;
  return <JobDetail jobId={jobId} />;
}
