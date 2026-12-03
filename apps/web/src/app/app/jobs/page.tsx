import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobsList } from '@/features/jobs/jobs-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('jobs');
  return { title: t('metaTitle') };
}

export default function Page() {
  return <JobsList />;
}
