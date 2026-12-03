import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { InterviewDetail } from '@/features/interviews/interview-detail';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('interviewDetail');
  return { title: t('metaTitle') };
}

export default async function Page({ params }: PageProps<'/app/interviews/[interviewId]'>) {
  const { interviewId } = await params;
  return <InterviewDetail interviewId={interviewId} />;
}
