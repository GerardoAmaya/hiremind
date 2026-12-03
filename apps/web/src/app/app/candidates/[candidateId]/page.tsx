import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CandidateDetail } from '@/features/candidates/candidate-detail';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('candidateDetail');
  return { title: t('metaTitle') };
}

export default async function Page({ params }: PageProps<'/app/candidates/[candidateId]'>) {
  const { candidateId } = await params;
  return <CandidateDetail candidateId={candidateId} />;
}
