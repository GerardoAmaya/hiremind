import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { JobWizard } from '@/features/jobs/job-wizard';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('jobWizard');
  return { title: t('metaTitle') };
}

export default function Page() {
  return <JobWizard />;
}
