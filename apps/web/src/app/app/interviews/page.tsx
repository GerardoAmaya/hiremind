import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { InterviewsBoard } from '@/features/interviews/interviews-board';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('interviews');
  return { title: t('metaTitle') };
}

export default function Page() {
  return <InterviewsBoard />;
}
