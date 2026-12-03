import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidatesList } from '@/features/candidates/candidates-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidates');
  return { title: t('metaTitle') };
}

export default function Page() {
  return <CandidatesList />;
}
