import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateUpload } from '@/features/candidates/candidate-upload';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateUpload');
  return { title: t('metaTitle') };
}

export default function Page() {
  return <CandidateUpload />;
}
